# OpenShift Virtualization

Install the OpenShift Virtualization Operator, then prepare the cluster to run virtual machines: a default storage class for virtual machine disks, a network that connects virtual machines to VLAN 100, and a dedicated live migration network on VLAN 300.

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- You have completed [Workload availability](workload-availability.md).
- A storage class for virtual machine disks exists. See [Storage](storage.md). Use ReadWriteMany (RWX) access and Block volume mode: live migration requires RWX, and Block performs better than Filesystem. See the [Storage prerequisites](../prerequisites/storage.md).
- The node network policies from [Networking](networking.md) are applied, either the **Linux bridge** tab (`br1`) or the **Data plane bond** tab (`bond1.100` and `bond1.300`), and show `Available` in `oc get nncp`.
- Intel VT-x or AMD-V virtualization extensions and the NX (no execute) flag are enabled in the BIOS of every worker.
- All workers have the same CPU model, or live migration between them can fail.

## 1. Install the OpenShift Virtualization Operator

In the web console:

1. Go to **Ecosystem** > **Software Catalog**.
2. Type `Virtualization` in the **Filter by keyword** field and click the **OpenShift Virtualization** tile with the **Red Hat** source label.
3. Click **Install**.
4. Set the options below and click **Install**.

| Field               | Value                                                                           |
| :---                | :---                                                                            |
| Update channel      | `stable`                                                                        |
| Installed Namespace | **Operator recommended namespace** (`openshift-cnv`). Any other namespace fails |
| Approval strategy   | **Automatic**. Manual approval risks an unsupported version mismatch            |

## 2. Create the HyperConverged instance

The `HyperConverged` instance deploys all OpenShift Virtualization components.

1. When the install finishes, click **Create HyperConverged**.
2. Keep the default settings and click **Create**.

Wait until the instance is available and the pods are running:

```shell
oc wait --for=condition=Available hco/kubevirt-hyperconverged -n openshift-cnv --timeout=900s
oc get pods -n openshift-cnv   # all pods Running
```

## 3. Set the default storage class for virtual machines

OpenShift Virtualization uses the virt-default storage class for virtual machine disks and boot source images. It takes precedence over the cluster default storage class. Without a default storage class, boot source images are not imported and disks stay `Pending`.

With ODF, if you selected **Set default StorageClass for virtualization** when you created the storage system, the RBD virtualization class is already the virt-default: check it with the first command and skip the patch. Otherwise, check which storage classes are marked as default, then mark the class for virtual machines:

```shell
oc get sc -o custom-columns=NAME:.metadata.name,VIRT-DEFAULT:.metadata.annotations.storageclass\.kubevirt\.io/is-default-virt-class     # the virt-default shows true
oc get sc     # the cluster default shows "(default)"
oc patch storageclass <storage_class_name> \
  -p '{"metadata": {"annotations": {"storageclass.kubevirt.io/is-default-virt-class": "true"}}}'
```

Mark only one storage class as virt-default. With OpenShift Data Foundation, use the Ceph RBD class, such as `ocs-storagecluster-ceph-rbd-virtualization`, rather than CephFS.

Check the storage profile that OpenShift Virtualization created for the class:

```shell
oc get storageprofile
oc describe storageprofile <storage_class_name>   # look for ReadWriteMany and Block under Claim Property Sets
```

!!! info "The storage profile status is empty"

    An empty status means the Containerized Data Importer (CDI) does not recognize the provisioner, and you must set the access and volume modes yourself. Use only modes that the storage class supports, or provisioning fails.

    ```shell
    oc edit storageprofile <storage_class_name>
    ```

    ```yaml
    spec:
      claimPropertySets:
        - accessModes:
            - ReadWriteMany
          volumeMode: Block
    ```

## 4. Create the virtual machine network

A network attachment definition (NAD) connects virtual machines to the Linux bridge on the nodes. The NAD must be in the same project as the virtual machines. This example uses a project named `poc-vms`:

```shell
oc new-project poc-vms
```

Pick the tab that matches the node network policy you applied, save the NAD as `nad-vlan100.yaml`, and create it.

=== "Linux bridge"

    The `br1` bridge has the NIC as its port, so the switch port must trunk VLAN 100. The NAD tags virtual machine traffic with VLAN 100. No VLAN interface is needed on the node.

    ```yaml
    apiVersion: k8s.cni.cncf.io/v1
    kind: NetworkAttachmentDefinition
    metadata:
      name: vlan100
      namespace: poc-vms
      annotations:
        k8s.v1.cni.cncf.io/resourceName: bridge.network.kubevirt.io/br1
    spec:
      config: |
        {
          "cniVersion": "0.3.1",
          "name": "vlan100",
          "type": "bridge",
          "bridge": "br1",
          "macspoofchk": false,
          "vlan": 100,
          "disableContainerInterface": true,
          "preserveDefaultVlan": false
        }
    ```

=== "Data plane bond"

    The [Data plane bond](networking.md#3-create-the-node-network-policy) policy puts the `br1` bridge on the `bond1.100` VLAN interface, which already strips the VLAN tag, so leave the VLAN out of the NAD.

    ```yaml
    apiVersion: k8s.cni.cncf.io/v1
    kind: NetworkAttachmentDefinition
    metadata:
      name: vlan100
      namespace: poc-vms
      annotations:
        k8s.v1.cni.cncf.io/resourceName: bridge.network.kubevirt.io/br1
    spec:
      config: |
        {
          "cniVersion": "0.3.1",
          "name": "vlan100",
          "type": "bridge",
          "bridge": "br1",
          "macspoofchk": false,
          "disableContainerInterface": true
        }
    ```

```shell
oc apply -f nad-vlan100.yaml
```

| Field                                        | Value                                                                                          |
| :---                                         | :---                                                                                           |
| `metadata.name` and `config.name`            | The same name, such as `vlan100`                                                               |
| `metadata.namespace`                         | The project where the virtual machines run                                                     |
| `k8s.v1.cni.cncf.io/resourceName` annotation | `bridge.network.kubevirt.io/<bridge>`. Virtual machines run only on nodes that have the bridge |
| `config.type`                                | `bridge`. Do not change it                                                                     |
| `config.bridge`                              | The bridge name from the node network policy, `br1`                                            |
| `config.vlan`                                | The VLAN tag, only when the bridge port is a trunk                                             |
| `config.macspoofchk`                         | `true` to allow only one MAC address out of each virtual machine interface                     |

Do not add an `ipam` section: IP address management in a NAD for virtual machines is not supported. Virtual machines get addresses from DHCP on VLAN 100, or from their own static configuration.

!!! info "Create the NAD in the web console"

    Go to **Networking** > **NetworkAttachmentDefinitions**, select the project, and click **Create Network Attachment Definition**. Select **CNV Linux bridge** as the **Network Type**, enter `br1` as the **Bridge Name**, and enter the **VLAN Tag Number** only for the **Linux bridge** layout.

## 5. Configure the live migration network

A dedicated network keeps live migration traffic from saturating virtual machine and storage traffic. It needs the `bond1.300` interface from the **Data plane bond** policy on the [Networking](networking.md) page. With the **Linux bridge** layout, skip this step, or add a VLAN 300 interface to that policy and use it as `master`. The NAD uses `macvlan` on `bond1.300` and assigns an address to each `virt-handler` pod from a range with `whereabouts`. The range below is an example: use an unused subnet on VLAN 300 that does not overlap any other network.

Save as `nad-live-migration.yaml` and create it:

```yaml
apiVersion: k8s.cni.cncf.io/v1
kind: NetworkAttachmentDefinition
metadata:
  name: live-migration
  namespace: openshift-cnv
spec:
  config: |
    {
      "cniVersion": "0.3.1",
      "name": "live-migration",
      "type": "macvlan",
      "master": "bond1.300",
      "mode": "bridge",
      "ipam": {
        "type": "whereabouts",
        "range": "10.30.0.0/24"
      }
    }
```

```shell
oc apply -f nad-live-migration.yaml
```

| Field                | Value                                                                                          |
| :---                 | :---                                                                                           |
| `metadata.namespace` | `openshift-cnv`                                                                                |
| `config.type`        | `macvlan`                                                                                      |
| `config.master`      | The node interface for live migration, `bond1.300`. It must have the same name on every worker |
| `ipam.range`         | A subnet on VLAN 300 that does not overlap the machine, pod, service, or storage networks      |

Then select the network for live migration. The `virt-handler` pods restart and connect to it.

=== "Web console"

    1. Go to **Virtualization** > **Settings**.
    2. On the **Cluster** tab, click **General settings**, then **Live Migration**.
    3. Select `live-migration` from the **Live migration network** list.

=== "CLI"

    ```shell
    oc patch hco kubevirt-hyperconverged -n openshift-cnv --type merge \
      -p '{"spec": {"virtualization": {"liveMigrationConfig": {"network": "live-migration"}}}}'
    ```

## 6. Download virtctl

`virtctl` manages virtual machines from the command line, such as starting, stopping, connecting to the console, and migrating.

1. In the web console, go to the **Virtualization** page.
2. Click the question mark (**?**) icon at the top right and select **Command Line Tools**.
3. In the **virtctl - KubeVirt command line interface** section, click **Download virtctl** for your operating system.

On Linux:

```shell
tar -xvf <virtctl_archive>.tar.gz
chmod +x virtctl
sudo mv virtctl /usr/local/bin/
virtctl version
```

## 7. Verify

```shell
oc get csv -n openshift-cnv                     # OpenShift Virtualization shows Succeeded
oc get hco -n openshift-cnv kubevirt-hyperconverged \
  -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'   # Available=True, Degraded=False
oc get net-attach-def -n poc-vms
oc get net-attach-def -n openshift-cnv
```

Create a test virtual machine:

1. Go to **Virtualization** > **VirtualMachines**, select the `poc-vms` project, and click **Create**.
2. Select **Create from Template**, enter a name, and click **Next**.
3. Select a template that shows an available boot source and click **Next**.
4. Optional: on the **Network** tab, add an interface on the `vlan100` network.
5. Click **Next**, select **Start this VirtualMachine after creation**, and click **Create VirtualMachine**.

Live-migrate it, from the VM's **Actions** menu > **Migrate** > **Compute**, or with `virtctl`:

```shell
oc get vmi -n poc-vms                  # note the node
virtctl migrate <vm_name> -n poc-vms
oc get vmi -n poc-vms                  # the VM runs on another node
oc get vmi <vm_name> -n poc-vms -o jsonpath='{.status.migrationState.targetNodeAddress}'   # an address in the live migration range
```

## Troubleshooting

| Symptom                                                | Check                                                                                                                             |
| :---                                                   | :---                                                                                                                              |
| The Operator install fails                             | It must be in the `openshift-cnv` namespace                                                                                       |
| `HyperConverged` is not `Available`                    | Run `oc get hco kubevirt-hyperconverged -n openshift-cnv -o yaml` and read the conditions. Check `oc get pods -n openshift-cnv`   |
| Templates show no boot source, or disks stay `Pending` | No default or virt-default storage class. Run `oc get sc` and step 3                                                              |
| Disks fail to provision                                | The storage profile has no or unsupported access and volume modes. Run `oc describe storageprofile <storage_class_name>`          |
| **Migrate** is unavailable or the migration is refused | Run `oc describe vmi <vm_name>` and check `LiveMigratable`. RWO disks and passthrough devices, such as GPUs, block live migration |
| Migration fails between some nodes                     | The workers have different CPU models, or the target node does not support the VM's host model CPU                                |
| A VM with the `vlan100` network does not schedule      | The bridge is missing on the nodes. Check `oc get nncp` and the `resourceName` annotation in the NAD                              |
| A VM on `vlan100` gets no traffic                      | The switch does not carry VLAN 100 to the port, or the VLAN is set both on the node and in the NAD                                |
| `targetNodeAddress` is not in the live migration range | The `network` field is not set, or the `virt-handler` pods have not restarted. Check `oc get pods -n openshift-cnv`               |

## More information

- [Installing OpenShift Virtualization](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/installing) — CPU, storage, and resource overhead requirements, and the web console install procedure.
- [Postinstallation configuration](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/postinstallation-configuration) — automated defaults, node placement, network setup, and the self validation checkup.
- [Storage](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/storage) — storage profiles and the default and virt-default storage classes.
- [Networking](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/networking) — Linux bridge NADs, OVN-Kubernetes localnet as an alternative, and attaching virtual machines to networks.
- [Live migration](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/live-migration) — requirements, permissions, limits and timeouts, and the dedicated migration network.
- [Getting started](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/getting-started) — installing and using `virtctl`.
- [Creating virtual machines](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/creating-virtual-machines) — creating virtual machines from templates, instance types, and the CLI.
