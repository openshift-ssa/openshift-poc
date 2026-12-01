# Migration Toolkit for Virtualization

Migration Toolkit for Virtualization (MTV) moves virtual machines from VMware vSphere and other platforms to OpenShift Virtualization. This page installs MTV 5.0, connects it to vCenter, and creates the network and storage maps that migration plans use. Running migrations is covered in the Workloads section.

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- OpenShift Virtualization is installed, and the VM network on VLAN 100 exists. See [OpenShift Virtualization](virtualization.md).
- A default storage class exists. See [Storage](storage.md).
- The firewall lets the OpenShift nodes reach vCenter and the ESXi hosts that run the source VMs. See [Firewall](../prerequisites/networking.md#requests-for-other-teams) on the Networking prerequisites page.

    | Port | Protocol | From            | To                       | Purpose                                                  |
    | :--- | :---     | :---            | :---                     | :---                                                     |
    | 443  | TCP      | OpenShift nodes | vCenter                  | Provider inventory, disk transfer login                  |
    | 443  | TCP      | OpenShift nodes | ESXi hosts               | Disk transfer                                            |
    | 22   | TCP      | OpenShift nodes | ESXi hosts               | Storage copy offload, SSH clone method                   |
    | 443  | TCP      | OpenShift nodes | Storage array management | Storage copy offload, array API. Check the vendor's port |

- vCenter runs vSphere 6.5 or later.
- You have the vCenter URL and user, and the port groups and datastores to map, from the **Migration source (vCenter)** table of the [prerequisites worksheet](../prerequisites/prerequisites.docx).
- You have a vCenter user, such as `mtv@vsphere.local`, with a role that has the [minimum MTV privileges](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html-single/planning_your_migration_to_red_hat_openshift_virtualization/index#ref_vmware-privileges_mtv) on the data center, propagated to child objects.

## 1. Install the MTV Operator

In the web console:

1. Go to **Ecosystem** > **Software Catalog**.
2. Search for `mtv-operator` and click **Migration Toolkit for Virtualization Operator**.
3. Click **Install**, keep the default settings, and click **Install** again. The Operator installs into the `openshift-mtv` project.

## 2. Create the ForkliftController instance

The `ForkliftController` starts the MTV controller, API, validation, and console plugin pods.

1. When the **Create ForkliftController** button becomes active, click it.
2. Keep the default settings and click **Create**.
3. When the console prompts you to reload the page, reload it. **Migration for Virtualization** appears under **Virtualization** in the navigation.

Confirm that the Operator and its pods are running:

```shell
oc get csv -n openshift-mtv                   # mtv-operator shows Succeeded
oc get forkliftcontroller -n openshift-mtv
oc get pods -n openshift-mtv                  # forklift-* pods Running
```

The local cluster is already available as a destination provider named `host` in `openshift-mtv`. You do not need to add it.

## 3. Add the vSphere source provider

1. Go to **Migration for Virtualization** > **Providers**.
2. Click **Create Provider**, select the `openshift-mtv` project, and click **VMware**.
3. Fill in the fields below and click **Create provider**.

| Field                       | Value                                                                                                                                            |
| :---                        | :---                                                                                                                                             |
| Provider resource name      | `vcenter`                                                                                                                                        |
| Endpoint type               | **vCenter**                                                                                                                                      |
| URL                         | `https://vcenter.example.com/sdk`. If you use a CA certificate, the host name must match it                                                      |
| Username                    | The vCenter user, such as `mtv@vsphere.local`                                                                                                    |
| Password                    | The vCenter user's password                                                                                                                      |
| CA certificate              | Upload the vCenter CA, or click **Fetch certificate from URL**. Leave empty to use the system CA                                                 |
| Skip certificate validation | Turn on only for a quick test against a self-signed vCenter                                                                                      |
| VDDK init image             | Leave empty. This POC does not use the VMware Virtual Disk Development Kit (VDDK); see [Choose a disk copy method](#4-choose-a-disk-copy-method) |

The provider can take a few minutes to reach **Ready**.

!!! info "Use a dedicated migration network"

    By default, disks are copied over the ESXi management network. To use a faster network, click the number in the **Hosts** column of the provider, select hosts, click **Select migration network**, and enter the network and ESXi admin credentials. The network needs at least 10 Gbps, and a non-default MTU must match the OpenShift transfer network. See [Selecting a migration network for a VMware source provider](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html-single/planning_your_migration_to_red_hat_openshift_virtualization/index#proc_selecting-migration-network-for-vmware-source-provider_vmware).

## 4. Choose a disk copy method

This POC does not use VDDK, which Broadcom no longer offers as a public download. MTV copies disks in one of two ways without it:

| Method                       | Cold migration | Warm migration | Use when                                                                                                                            |
| :---                         | :---:          | :---:          | :---                                                                                                                                |
| Network copy (default)       | Yes            | No             | Any VM on a VMFS or NFS datastore. Nothing extra to set up, but slower than storage copy offload                                    |
| Storage copy offload (XCOPY) | Yes            | Yes            | The VMs are on an iSCSI or Fibre Channel datastore on a supported array, and the cluster uses the same array through its CSI driver |

- **Network copy:** MTV reads the disks from vSphere over HTTPS and converts them with `virt-v2v`. The VMs are powered off for the whole copy, so test with small VMs, or plan a longer downtime for large ones.
- **Storage copy offload:** the ESXi host tells the array to clone each disk to a new OpenShift volume on the same array, so no disk data crosses the network. The supported arrays are Hitachi Vantara, NetApp ONTAP, Pure Storage FlashArray, Dell PowerMax, PowerFlex, and PowerStore, HPE 3PAR and Primera, Infinidat InfiniBox, and IBM FlashSystem. The target is the array's storage class, not OpenShift Data Foundation.

!!! warning "What needs VDDK"

    Without VDDK, you cannot migrate VMs on vSAN datastores, run warm migration without storage copy offload, or use Deep Inspection. If the POC needs any of these, get VDDK through your VMware account and follow [Creating a VDDK image](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html-single/planning_your_migration_to_red_hat_openshift_virtualization/index#proc_creating-vddk-image_mtv).

### Set up storage copy offload

Skip this if you use network copy only. Do it before you create the storage map. You need the array's CSI driver installed and its storage class working, a vCenter user with a `StorageOffloader` role, and SSH access to the ESXi hosts. Follow [Migrating VMware virtual machines by using storage copy offload](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-vmware_mtv#con_about-storage-copy-offload_vmware) for the details of each step:

1. Turn on the feature:

    ```shell
    oc patch forkliftcontrollers.forklift.konveyor.io forklift-controller -n openshift-mtv \
      --type merge -p '{"spec": {"feature_copy_offload": "true"}}'
    ```

2. Set up the SSH clone method, the recommended one, so that MTV can run `vmkfstools` on the ESXi hosts.
3. Create a `Secret` in `openshift-mtv` with the array API credentials. The keys depend on the vendor.
4. In the storage map in step 6, set **Offload plugin** to **vSphere XCOPY**, and select the storage secret and the storage product.

Delete existing snapshots of the VMs before you migrate them. With snapshots, the copy falls back to a slower software clone. A migration plan must use offload for every storage mapping or for none.

## 5. Create the network map

A network map connects each source vSphere network to a network on the cluster. Create it once, and reuse it in migration plans.

1. Go to **Migration for Virtualization** > **Network maps**.
2. Click **Create network map** > **Create with form**.
3. Fill in the fields below, click **Add mapping** for each extra source network, and click **Create**.

| Field            | Value                                                                                                                  |
| :---             | :---                                                                                                                   |
| Network map name | `vcenter-network-map`                                                                                                  |
| Project          | `openshift-mtv`                                                                                                        |
| Source provider  | `vcenter`                                                                                                              |
| Target provider  | `host`                                                                                                                 |
| Source network   | A vSphere port group, such as `VM Network`                                                                             |
| Target network   | The VLAN 100 NAD from [OpenShift Virtualization](virtualization.md), such as `poc-vms/vlan100`, or the **Pod network** |

- **VLAN 100 NAD:** MTV preserves VM MAC addresses, so VMs that land on the same VLAN keep their network identity. Use this for most POC VMs.
- **Pod network:** VMs get a cluster-internal address. Use this only for VMs that do not need to keep their IP address.

A NAD works only for VMs in its own project, so use `poc-vms` as the target namespace in migration plans, or create the NAD in the target namespace.

## 6. Create the storage map

A storage map sends the disks from each source datastore to a storage class.

1. Go to **Migration for Virtualization** > **Storage maps**.
2. Click **Create storage map** > **Create with form**.
3. Fill in the fields below, click **Add mapping** for each extra datastore, and click **Create**.

| Field                              | Value                                                                                                                                                                                                                                |
| :---                               | :---                                                                                                                                                                                                                                 |
| Storage map name                   | `vcenter-storage-map`                                                                                                                                                                                                                |
| Project                            | `openshift-mtv`                                                                                                                                                                                                                      |
| Source provider                    | `vcenter`                                                                                                                                                                                                                            |
| Target provider                    | `host`                                                                                                                                                                                                                               |
| Source storage                     | A datastore that holds the source VMs                                                                                                                                                                                                |
| Target storage                     | The virtualization default storage class from [OpenShift Virtualization](virtualization.md), such as `ocs-storagecluster-ceph-rbd-virtualization`. For storage copy offload, the storage class of the array that holds the datastore |
| Access mode (Advanced options)     | **ReadWriteMany** if the storage class supports it, so migrated VMs can live migrate. The default is ReadWriteOnce                                                                                                                   |
| Offload options (Advanced options) | Storage copy offload only: **Offload plugin** **vSphere XCOPY**, the array storage secret, and the storage product. Leave empty for network copy                                                                                     |

!!! info "Other source providers"

    MTV also migrates from these platforms. Each has its own prerequisites and provider form:

    - **Red Hat Virtualization** 4.4 SP1 or later. See [Planning a migration from Red Hat Virtualization](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-rhv_mtv).
    - **OpenStack** 16.1 or later. See [Planning a migration from OpenStack](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-osp_mtv).
    - **OVA files** exported from vSphere, on an NFS share. See [Planning a migration from OVA](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-ova_mtv).
    - **Microsoft Hyper-V** on Windows Server 2019 or later. See [Planning a migration from Microsoft Hyper-V](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-hyperv_mtv).
    - **Another OpenShift Virtualization cluster**, including live migration between clusters. See [Planning a migration from OpenShift Virtualization](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-cnv_mtv).
    - **Amazon EC2** (Technology Preview). See [Planning a migration from AWS EC2](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-aws_mtv).

## 7. Verify

```shell
oc get forkliftcontroller -n openshift-mtv
oc get pods -n openshift-mtv                     # all pods Running
oc get providers -n openshift-mtv                # host and vcenter both Ready
oc get networkmaps,storagemaps -n openshift-mtv
```

In the console, **Migration for Virtualization** > **Providers** shows both providers as **Ready**, and the `vcenter` provider lists your hosts and VMs.

## Troubleshooting

| Symptom                                                     | Check                                                                                                                                                                                                                                                                                                                                                                                                        |
| :---                                                        | :---                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Migration for Virtualization** is not in the console      | Reload the page. Check that the `forklift-ui-plugin` pod is running with `oc get pods -n openshift-mtv`                                                                                                                                                                                                                                                                                                      |
| No `forklift-*` pods except the Operator                    | The `ForkliftController` was not created. Create it from the Operator page                                                                                                                                                                                                                                                                                                                                   |
| The vSphere provider stays not ready                        | Open the provider and read its conditions. Check that the URL ends in `/sdk`, the credentials are correct, and port 443 to vCenter is open                                                                                                                                                                                                                                                                   |
| The provider shows a certificate error                      | The URL host name does not match the vCenter certificate, or the CA is missing. Upload the CA, or fetch it from the URL                                                                                                                                                                                                                                                                                      |
| The provider is ready but lists no VMs                      | The vCenter user's role is missing privileges, or was not propagated to child objects                                                                                                                                                                                                                                                                                                                        |
| The VLAN 100 network is not in the target list              | The network attachment definition is missing or in another project. See [OpenShift Virtualization](virtualization.md)                                                                                                                                                                                                                                                                                        |
| A storage copy offload migration is slow, or the plan fails | The VM has snapshots, the array is not on the supported list, or the plan mixes offload and non-offload mappings. See [Troubleshooting storage copy offload](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/migrating_your_virtual_machines_to_red_hat_openshift_virtualization/assembly_troubleshooting-migration_mtv#ref_troubleshooting-storage-copy-offload_mtv) |

To collect data for a support case, run the MTV must-gather:

```shell
oc adm must-gather --image=registry.redhat.io/migration-toolkit-virtualization/mtv-must-gather-rhel8:latest
```

## More information

- [Installing and configuring the MTV Operator](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_installing-mtv-operator_mtv) — web console and CLI installs, and every `ForkliftController` parameter.
- [Software compatibility guidelines](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html-single/planning_your_migration_to_red_hat_openshift_virtualization/index#ref_compatibility-guidelines_mtv) — supported OpenShift, OpenShift Virtualization, and source platform versions for MTV 5.0.
- [Ports](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html-single/planning_your_migration_to_red_hat_openshift_virtualization/index#ref_ports_mtv) — firewall ports for every source platform.
- [VMware prerequisites](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_provider-specific-requirements-for-migration_mtv) — source VM requirements, the full privilege list, and creating a vCenter role.
- [Planning a migration from VMware vSphere](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-vmware_mtv) — adding providers, network and storage maps, migration networks, and creating migration plans.
- [Migrating VMware virtual machines by using storage copy offload](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-vmware_mtv#con_about-storage-copy-offload_vmware) — supported arrays, the SSH and VIB clone methods, vendor secret keys, and the offload storage map.
- [Your move to OpenShift Virtualization doesn't have to wait for VDDK](https://www.redhat.com/en/blog/your-move-red-hat-openshift-virtualization-doesnt-have-wait-vddk) — Red Hat's overview of migrating without VDDK and when you still need it.
- [Mapping networks and storage in migration plans](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_mapping-networks-storage_mtv) — ownerless and plan-specific maps, and static IP options per vNIC.
- [Troubleshooting migration](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/migrating_your_virtual_machines_to_red_hat_openshift_virtualization/assembly_troubleshooting-migration_mtv) — logs, error messages, and the must-gather tool.
- [MTV 5.0 release notes](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/release_notes) — new features, known issues, and fixed issues.
