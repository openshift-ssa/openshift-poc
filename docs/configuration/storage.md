# Storage

After the install, the cluster has no storage class for persistent volumes. Add one from OpenShift Data Foundation (ODF) on the worker secondary disks, or from a vendor CSI driver for an external array, and make it the default. The registry, monitoring, and most applications depend on it.

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- You have chosen a storage option on the [Storage prerequisites](../prerequisites/storage.md#choose-a-storage-option) page and recorded it in the [prerequisites worksheet](../prerequisites/prerequisites.docx).
- For ODF: each of `worker0`, `worker1`, and `worker2` has at least one empty raw SSD or NVMe secondary disk, and the workers have the extra CPU and memory listed on the [Hardware](../prerequisites/hardware.md) page.
- For an external array: the storage network is up on every worker, such as VLAN 200 on `bond1.200` with MTU 9000. See [Networking](networking.md).

## 1. Install the storage provider

=== "OpenShift Data Foundation"

    ODF runs Ceph on the worker secondary disks and provides block, file (RWX), and object storage. The Local Storage Operator turns the raw disks into local persistent volumes that ODF consumes.

    **Install the Local Storage Operator.** In the web console:

    1. Go to **Ecosystem** > **Software Catalog**.
    2. Search for `local storage` and click **Local Storage Operator**.
    3. Click **Install**. Keep the update channel `stable`, the installation mode **A specific namespace on the cluster**, and the namespace `openshift-local-storage`.
    4. Click **Install** and wait for the green tick.

    **Install the ODF Operator:**

    1. Go to **Ecosystem** > **Software Catalog**.
    2. Search for `OpenShift Data Foundation` and click **OpenShift Data Foundation**.
    3. Click **Install** and set the fields below.
    4. Click **Install**. The web console reloads when the Operator is ready, and **Storage** > **Data Foundation** appears.

    | Field               | Value                                      |
    | :---                | :---                                       |
    | Update channel      | `stable-5.x`                               |
    | Installation mode   | **A specific namespace on the cluster**    |
    | Installed Namespace | `openshift-storage` (Operator recommended) |
    | Update approval     | **Automatic** or **Manual**                |
    | Console plugin      | **Enable**                                 |

    **Create the storage system:**

    1. Go to **Storage** > **Data Foundation** > **Storage Systems** and click **Create StorageSystem**.
    2. On **Backing storage**, select **Create a new StorageClass using the local storage devices** and click **Next**.
    3. On **Optional settings**, select **Use Ceph RBD as the default StorageClass**. If the POC includes OpenShift Virtualization, also select **Set default StorageClass for virtualization**. Click **Next**.
    4. On **Create local volume set**, set the fields below, click **Next**, and confirm with **Yes**.
    5. On **Capacity and nodes**, check that the three workers are listed, keep the **Balanced** performance profile, and click **Next**.
    6. Keep the defaults on **Advanced settings** and **Security and network**, unless you use the storage VLAN (see below).
    7. On **Review and create**, click **Create StorageSystem**.

    | Field                  | Value                                                                        |
    | :---                   | :---                                                                         |
    | LocalVolumeSet name    | `localblock`, also used as the storage class name                            |
    | Filter disks           | **Disks on all nodes**, or **Disks on selected nodes** for the three workers |
    | Disk Type              | `SSD/NVMe`. SSD is the only supported disk type                              |
    | Volume Mode (Advanced) | `Block` (default)                                                            |
    | Disk Size (Advanced)   | Minimum 100 GB                                                               |
    | Maximum Disks Limit    | Empty to use every matching disk                                             |

    !!! info "Use the storage VLAN for Ceph traffic (Multus)"

        By default, Ceph traffic uses the pod network. To put it on the storage VLAN, such as `bond1.200`, create a `NetworkAttachmentDefinition` in `openshift-storage` before you create the storage system, as in [Creating network attachment definitions](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html-single/managing_and_allocating_storage_resources/index#creating-network-attachment-definitions_rhodf). Then select **Custom (Multus)** on the **Security and network** page. With one storage VLAN, select its NAD as the **Public Network Interface**, and leave **Cluster Network Interface** blank. See [Multus support](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html-single/planning_your_deployment/index#multi-network-plugin-multus-support_rhodf) in the ODF planning guide.

    !!! info "Reusing disks from an earlier install"

        ODF uses only empty disks with no partitions, LVM physical volumes, or file systems. If the disks hold data from an earlier ODF or Ceph cluster, select **Enable forceful deployment** on **Advanced settings** and type `CONFIRM`. This wipes every disk the storage system uses.

    **Verify.** The deployment takes several minutes:

    ```shell
    oc get storagecluster -n openshift-storage    # PHASE Ready
    oc get pods -n openshift-storage              # all Running or Completed, one rook-ceph-osd pod per disk
    oc get storageclass
    ```

    In the web console, **Storage** > **Data Foundation** > **Storage Systems** > **ocs-storagecluster** shows a green tick when the cluster is healthy. ODF creates these storage classes:

    | Storage class                                | Type                               | Use it for                                                                                                                  |
    | :---                                         | :---                               | :---                                                                                                                        |
    | `ocs-storagecluster-ceph-rbd`                | Block (Ceph RBD), RWO              | **Default.** Monitoring, databases, and most applications                                                                   |
    | `ocs-storagecluster-ceph-rbd-virtualization` | Block (Ceph RBD), RWX block        | Virtual machine disks. Marked as the virtualization default if you selected **Set default StorageClass for virtualization** |
    | `ocs-storagecluster-cephfs`                  | File (CephFS), RWX                 | The registry with 2 or more replicas, and shared volumes                                                                    |
    | `ocs-storagecluster-ceph-rgw`                | Object (Ceph RGW)                  | S3 buckets through object bucket claims                                                                                     |
    | `openshift-storage.noobaa.io`                | Object (Multicloud Object Gateway) | S3 buckets, such as for Loki                                                                                                |
    | `localblock`                                 | Local block volumes from the LSO   | ODF only. Do not use it for workloads                                                                                       |

    ODF also creates a `VolumeSnapshotClass` for RBD and CephFS volumes, such as `ocs-storagecluster-rbdplugin-snapclass`. Check them with `oc get volumesnapshotclass`.

=== "Vendor CSI driver"

    An external array is connected through the vendor's CSI driver, usually installed by a certified Operator, such as Dell Container Storage Modules, NetApp Trident, or Portworx. Steps and YAML differ by vendor, so follow the vendor's OpenShift guide for each step below.

    1. **Prepare the nodes.** For Fibre Channel and iSCSI, configure [multipathing](#multipathing) on the workers. If the vendor guide needs other node services, such as NVMe/TCP, apply its `MachineConfig`. The workers reboot one at a time. Some Operators do this for you.
    2. **Install the Operator.** Go to **Ecosystem** > **Software Catalog**, search for the vendor name, pick the certified Operator, and click **Install**. Confirm that it is certified for OpenShift {{ ocp_version }} in the [Red Hat Ecosystem Catalog](https://catalog.redhat.com/).
    3. **Create the driver instance.** On the Operator page, under **Provided APIs**, click **Create Instance** for the driver or cluster resource that the vendor guide names.
    4. **Connect the array.** Create the secret with the array API credentials and the backend resource, as the vendor guide describes.
    5. **Create the storage class.** Use the `provisioner` and `parameters` from the vendor guide. Set `allowVolumeExpansion: true` if the driver supports it, and add a `VolumeSnapshotClass` if it supports snapshots.

    Verify that the driver is registered on every worker and the storage class exists:

    ```shell
    oc get csidriver
    oc get csinode                 # each worker lists the vendor driver
    oc get storageclass
    ```

## 2. Set the default storage class

PVCs that do not name a storage class use the default one. Skip this step if ODF already marked `ocs-storagecluster-ceph-rbd` as `(default)`.

```shell
oc get storageclass
oc patch storageclass <storage_class> -p '{"metadata": {"annotations": {"storageclass.kubernetes.io/is-default-class": "true"}}}'
```

Keep exactly one default. If another class also shows `(default)`, remove the annotation from it:

```shell
oc patch storageclass <old_default> -p '{"metadata": {"annotations": {"storageclass.kubernetes.io/is-default-class": "false"}}}'
oc get storageclass    # only one class shows (default)
```

With more than one default, new PVCs get the most recently created default class, and the `MultipleDefaultStorageClasses` alert fires.

## 3. Test a volume

Write a file to a new PVC from one pod, then read it back from a second pod on a different worker. This tests the whole path: the storage class provisions the volume, and the CSI driver attaches, mounts, detaches, and reattaches it on another node.

Create the PVC and the writer pod:

```shell
oc new-project storage-test
oc apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: test-pvc
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 1Gi
---
apiVersion: v1
kind: Pod
metadata:
  name: pvc-writer
spec:
  restartPolicy: Never
  containers:
    - name: writer
      image: registry.access.redhat.com/ubi10/ubi-minimal
      command: ["sh", "-c", "echo Written at $(date) > /data/test.txt && cat /data/test.txt"]
      volumeMounts:
        - name: data
          mountPath: /data
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: test-pvc
EOF

oc wait pod/pvc-writer --for=jsonpath='{.status.phase}'=Succeeded --timeout=300s
oc get pvc test-pvc     # STATUS Bound
oc logs pvc-writer      # Written at <date>
```

Start the reader pod on a different worker, with the volume mounted read-only:

```shell
NODE=$(oc get pod pvc-writer -o jsonpath='{.spec.nodeName}')
oc apply -f - <<EOF
apiVersion: v1
kind: Pod
metadata:
  name: pvc-reader
spec:
  restartPolicy: Never
  affinity:
    nodeAffinity:
      requiredDuringSchedulingIgnoredDuringExecution:
        nodeSelectorTerms:
          - matchExpressions:
              - key: kubernetes.io/hostname
                operator: NotIn
                values: ["${NODE}"]
  containers:
    - name: reader
      image: registry.access.redhat.com/ubi10/ubi-minimal
      command: ["cat", "/data/test.txt"]
      volumeMounts:
        - name: data
          mountPath: /data
          readOnly: true
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: test-pvc
EOF

oc wait pod/pvc-reader --for=jsonpath='{.status.phase}'=Succeeded --timeout=300s
oc get pods -o wide     # the two pods ran on different nodes
oc logs pvc-reader      # the same line the writer wrote
```

Clean up:

```shell
oc delete project storage-test
```

To test RWX, repeat with `accessModes: [ReadWriteMany]` and `storageClassName: ocs-storagecluster-cephfs`, or the vendor's file storage class.

## Multipathing

Fibre Channel and iSCSI arrays reach each worker over two or more paths, through separate HBAs or NICs and separate switches. `multipathd` on the node groups those paths into one device, so I/O continues if a path fails. Configure it on the workers before you install the vendor CSI driver, unless the vendor Operator does it for you.

| Transport                                   | Multipathing                           | Configure                                               |
| :---                                        | :---                                   | :---                                                    |
| Fibre Channel                               | `multipathd` (device mapper multipath) | `multipath.conf` through a `MachineConfig`              |
| iSCSI                                       | `multipathd` (device mapper multipath) | `multipath.conf` and `iscsid` through a `MachineConfig` |
| NVMe/TCP and NVMe/FC                        | Native NVMe multipathing in the kernel | Nothing. Skip this section                              |
| Vendor protocol, such as Dell PowerFlex SDC | Vendor kernel module                   | The vendor guide. Skip this section                     |

### 1. Write multipath.conf

Get the `devices` entry for your array from the vendor's OpenShift or RHEL host connectivity guide. Do not guess the tuning values; wrong values can hang I/O or fail over too early. This template claims only the array and ignores every other disk, including the boot disk:

```text
defaults {
    user_friendly_names yes
    find_multipaths no
}

blacklist {
    device {
        vendor  ".*"
        product ".*"
    }
}

blacklist_exceptions {
    device {
        vendor  "<vendor>"
        product "<product>"
    }
}

devices {
    device {
        vendor  "<vendor>"
        product "<product>"
        # path_grouping_policy, path_selector, prio, failback, no_path_retry,
        # fast_io_fail_tmo, and dev_loss_tmo from the vendor guide
    }
}
```

| Section                | Purpose                                                                                                   |
| :---                   | :---                                                                                                      |
| `defaults`             | `find_multipaths no` creates a multipath device for every path that is not blacklisted, even single paths |
| `blacklist`            | Ignores every device by default, so local disks are never claimed                                         |
| `blacklist_exceptions` | The SCSI vendor and product strings of the array, from the vendor guide                                   |
| `devices`              | The vendor's tuning values for the array. With several arrays, add one entry per array to the same file   |

To read the vendor and product strings from a worker that already sees array LUNs:

```shell
oc debug node/worker0 -- chroot /host lsblk -S -o NAME,VENDOR,MODEL,TRAN
```

### 2. Apply it to the workers

The `MachineConfig` writes `/etc/multipath.conf` and enables `multipathd`. For iSCSI, it also enables `iscsid`; remove that unit for Fibre Channel. Applying it reboots the workers one at a time.

```shell
oc apply -f - <<EOF
apiVersion: machineconfiguration.openshift.io/v1
kind: MachineConfig
metadata:
  name: 99-worker-multipath
  labels:
    machineconfiguration.openshift.io/role: worker
spec:
  config:
    ignition:
      version: 3.5.0
    storage:
      files:
        - path: /etc/multipath.conf
          mode: 0644
          overwrite: true
          contents:
            source: data:text/plain;charset=utf-8;base64,$(base64 -w0 multipath.conf)
    systemd:
      units:
        - name: multipathd.service
          enabled: true
        - name: iscsid.service
          enabled: true
EOF

oc get mcp worker -w    # wait until UPDATED is True and UPDATING is False
```

Keep all arrays in one `multipath.conf` and one `MachineConfig`. A second `MachineConfig` that writes `/etc/multipath.conf` replaces the first. Add the same `MachineConfig` with the `master` role only if pods that use array volumes run on the control plane nodes.

### 3. Verify

After the CSI driver is installed and a volume from the array is attached to a pod on the worker:

```shell
oc debug node/worker0 -- chroot /host systemctl is-active multipathd   # active
oc debug node/worker0 -- chroot /host multipath -ll
```

Each LUN shows one `mpath` device with two or more paths, all `active ready running`:

```text
mpatha (3600a098038303634722b4d59646c4436) dm-2 VENDOR,PRODUCT
size=10G features='1 queue_if_no_path' hwhandler='1 alua' wp=rw
|-+- policy='service-time 0' prio=50 status=active
| `- 3:0:0:1 sdb 8:16 active ready running
`-+- policy='service-time 0' prio=10 status=enabled
  `- 4:0:0:1 sdc 8:32 active ready running
```

!!! info "Multipathing the boot disk"

    This section covers volumes from the array. If the nodes boot from a SAN LUN, Red Hat recommends enabling multipathing for the boot disk at install time. Turning it on after the install needs the `rd.multipath=default` and `root=/dev/disk/by-label/dm-mpath-root` kernel arguments, and the `blacklist` above must not block the boot LUN. See [Enable multipathing with kernel arguments on RHCOS](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/machine_configuration/machine-configs-configure#rhcos-enabling-multipath-day-2_machine-configs-configure).

## Troubleshooting

| Symptom                                                 | Check                                                                                                                                                                          |
| :---                                                    | :---                                                                                                                                                                           |
| The local volume set finds no disks                     | The disks are not empty, or smaller than the minimum disk size. Run `oc debug node/worker0 -- chroot /host lsblk -f` and look for partitions or file systems                   |
| The storage cluster stays `Progressing`                 | Run `oc get pods -n openshift-storage` and look for pods that are `Pending` or crashing. Pending pods usually mean too little worker CPU or memory                             |
| ODF deployed a minimal cluster                          | The selected nodes have less than 30 CPUs and 72 GiB of memory in total. Add worker resources; see the [Hardware](../prerequisites/hardware.md) page                           |
| A PVC stays `Pending`                                   | Run `oc describe pvc <name>` and read the events. Check that a default storage class exists, or that the PVC names a valid one                                                 |
| A PVC is `Bound` but the pod cannot mount it            | For an external array, check the storage network, multipathing, and host registration on the array. Run `oc describe pod <name>` for the error                                 |
| `multipath -ll` shows no devices                        | Run `oc get mcp worker` and check that the `MachineConfig` finished. Check `/etc/multipath.conf` on the node and that the vendor and product strings match the array           |
| A LUN shows only one path, or `faulty` paths            | A zoning or network problem, not multipathing. Check FC zoning for every initiator and target WWPN, or iSCSI reachability of every target portal, and host groups on the array |
| The worker pool is `Degraded` after the `MachineConfig` | Run `oc describe mcp worker`. Decode the file with `oc get mc 99-worker-multipath -o yaml` and check for syntax errors                                                         |
| The `MultipleDefaultStorageClasses` alert fires         | More than one storage class has the default annotation. Set it to `false` on all but one                                                                                       |

## More information

- [Deploying ODF using local storage devices](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/deploying_openshift_data_foundation_using_bare_metal_infrastructure/deploy-using-local-storage-devices_local-bare-metal) — the full bare metal procedure, including encryption, erasure coding, and every wizard option.
- [Verifying ODF deployment](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/deploying_openshift_data_foundation_using_bare_metal_infrastructure/verifying-odf-deployment_local-bare-metal) — the expected pods, health checks, storage classes, and Multus verification.
- [ODF: preparing to deploy on bare metal](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/deploying_openshift_data_foundation_using_bare_metal_infrastructure/preparing-to-deploy-odf-baremetal_rhodf) — node and disk requirements for local storage devices.
- [Dynamic provisioning](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/storage/dynamic-provisioning) — storage class parameters and changing the default storage class.
- [Enable multipathing with kernel arguments on RHCOS](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/machine_configuration/machine-configs-configure#rhcos-enabling-multipath-day-2_machine-configs-configure) — multipathing the boot disk after the install, and how machine configs roll out.
- [Using Container Storage Interface (CSI)](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/storage/using-container-storage-interface-csi) — how CSI drivers work, snapshots, cloning, and the drivers that ship with OpenShift.
- [Red Hat Ecosystem Catalog](https://catalog.redhat.com/) — certified CSI drivers and Operators for your storage array.
