# Storage

Decide where the cluster's persistent storage comes from and gather the details before the install. etcd always runs on the control plane install disks. Platform services and applications use a storage class that you add after the install, from software-defined storage (SDS) on the workers or from an external array with a vendor CSI driver.

## Choose a storage option

| Option                                  | Uses                                                      | Choose it when                                                                        |
| :---                                    | :---                                                      | :---                                                                                  |
| OpenShift Data Foundation (ODF)         | Worker [secondary disks](hardware.md#cluster-node-sizing) | No suitable array, or you need block, file (RWX), and object storage from one product |
| Portworx                                | Worker [secondary disks](hardware.md#cluster-node-sizing) | You already use or plan to evaluate Portworx                                          |
| External array with a vendor CSI driver | An existing SAN or NAS array                              | The array is already in place and the vendor has a certified driver for OpenShift 5   |

Both SDS options need the extra worker CPU and memory listed on the [Hardware](hardware.md) page. For an external array, confirm with the vendor that their CSI driver or Operator is certified for OpenShift 5.0 and supports the array firmware.

## Storage requirements

| Consumer                 | Access mode                  | Size                         | Notes                                                                                                 |
| :---                     | :---                         | :---                         | :---                                                                                                  |
| etcd                     | Local disk                   | Part of the install disk     | Local SSD or NVMe on each control plane node. Never on network storage. See [etcd disks](#etcd-disks) |
| Image registry           | RWX (or RWO with 1 replica)  | 100 GiB minimum              | RWX is required for 2 or more replicas. Block storage works but is not recommended for production     |
| Monitoring               | RWO, `Filesystem`            | Sized to retention           | One volume per Prometheus and Alertmanager replica. No raw block. NFS must be fully POSIX compliant   |
| Logging (Loki)           | Object storage and RWO block | Start with about 1 TB object | S3-compatible bucket for log data, plus block volumes for Loki's internal components                  |
| OpenShift Virtualization | RWX                          | Sum of virtual machine disks | Live migration requires RWX                                                                           |
| Applications             | Per application              | Per application              | Most applications need RWO; shared file systems need RWX                                              |

??? info "Object storage for logging"

    Loki stores logs in an S3-compatible bucket: ODF (Ceph RGW or Multicloud Object Gateway) or an S3-compatible array such as NetApp StorageGRID. Gather the endpoint URL, bucket name, access key, and secret key. The key needs `ListBucket`, `PutObject`, `GetObject`, `DeleteObject`, `GetObjectTagging`, and `PutObjectTagging` permissions. If the endpoint uses an internal CA, get the CA certificate too, or Loki silently drops logs. Loki is a short-term store, supported for up to 30 days of retention.

## External array

Skip this section if you use ODF or Portworx.

### Questions for the storage team

| Question                                                  | Why it matters                                                                  |
| :---                                                      | :---                                                                            |
| Array model and firmware version                          | Must match the vendor's CSI support matrix for OpenShift 5.0                    |
| Protocol: Fibre Channel, iSCSI, NVMe/TCP, NVMe/FC, or NFS | Decides cabling, network, and node configuration                                |
| Management API endpoint and an account for the CSI driver | The CSI driver creates and deletes volumes through the array API                |
| RWX support                                               | Needed for the registry with 2 replicas and for virtual machine live migration  |
| Snapshots and clones                                      | Needed for backups and fast virtual machine cloning                             |
| Capacity for the POC                                      | Cover the [storage requirements](#storage-requirements) above                   |
| Storage network: dedicated VLAN or interface, and MTU     | MTU 9000 must be set end to end; see [MTU and storage](networking.md#decisions) |

### Protocol details

| Protocol      | Transport | Ports                        | Multipathing                  |
| :---          | :---      | :---                         | :---                          |
| Fibre Channel | FC fabric | None                         | `dm-multipath` (`multipathd`) |
| iSCSI         | Ethernet  | 3260/TCP                     | `dm-multipath` (`multipathd`) |
| NVMe/TCP      | Ethernet  | 4420/TCP, 8009/TCP discovery | Native NVMe multipathing      |
| NVMe/FC       | FC fabric | None                         | Native NVMe multipathing      |
| NFS           | Ethernet  | 2049, 111                    | Not applicable                |

Multipathing and the iSCSI or NVMe services are enabled on the nodes after the install, usually by the vendor Operator or a machine config. Gather these values now:

=== "Fibre Channel"

    - HBA WWPNs for every worker, for zoning and host registration on the array
    - Zoning plan: at least two paths per node through separate fabrics
    - Whether the array uses ALUA, and the vendor's recommended `multipath.conf` settings

=== "iSCSI"

    - Target portal IP addresses, ideally on two subnets or VLANs
    - Storage VLAN ID, node IP addresses on that VLAN, and MTU
    - CHAP user and secret, if the array requires CHAP
    - The vendor's recommended `multipath.conf` settings

=== "NVMe/TCP"

    - Target portal IP addresses and the discovery port, if not 8009
    - Storage VLAN ID, node IP addresses on that VLAN, and MTU
    - Subsystem NQN, if the array does not create one per host

=== "NVMe/FC"

    - HBA WWPNs for every worker, for zoning
    - Zoning plan: at least two paths per node through separate fabrics
    - Confirmation that the HBA firmware and driver support NVMe/FC

=== "NFS"

    - NFS server address and export paths
    - NFS version (4.1 or later recommended) and export options, such as `no_root_squash` if the CSI driver needs it
    - Confirmation that the NFS implementation is fully POSIX compliant, if monitoring will use it

The FC WWPNs are collected with the other hardware details when you [boot each node from the RHEL 10 ISO](hardware.md#gather-hardware-details). Record the iSCSI initiator IQN and NVMe host NQN after the install; RHCOS generates them on each node.

## etcd disks

etcd is sensitive to disk write latency. Each control plane install disk must handle at least 50 sequential 8 KB writes per second with `fdatasync`, with a 99th percentile fsync latency under 10 ms. Heavily loaded clusters need 500 IOPS at 2 ms.

- Use local SSD or NVMe, preferably NVMe. Do not use NAS, SAN, iSCSI, NFS, or Ceph RBD.
- Keep network round-trip time between control plane nodes under 50 ms.

After the install, test each control plane disk from a debug shell on the node (`oc debug node/<node>`, then `chroot /host`):

```shell
sudo podman run --volume /var/lib/etcd:/var/lib/etcd:Z quay.io/cloud-bulldozer/etcd-perf
```

The output reports whether the 99th percentile fsync is fast enough for etcd.

## More information

- [Understanding persistent storage](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/storage/understanding-persistent-storage) — persistent volumes, claims, access modes, and volume modes.
- [Using Container Storage Interface (CSI)](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/storage/using-container-storage-interface-csi) — how CSI drivers work in OpenShift and which drivers ship with it.
- [Setting up and configuring the registry](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/registry/setting-up-and-configuring-the-registry) — registry storage requirements for bare metal, including RWX and RWO rules.
- [Storing and recording data for core platform monitoring](https://docs.redhat.com/en/documentation/monitoring_stack_for_red_hat_openshift/5.0/html/configuring_core_platform_monitoring/storing-and-recording-data) — persistent storage prerequisites and retention settings for Prometheus and Alertmanager.
- [Verifying cluster prerequisites for logging](https://docs.redhat.com/en/documentation/red_hat_openshift_logging/6.4/html/installing_logging/verifying-cluster-prerequisites) — the block and object storage Loki needs, and the required S3 permissions.
- [Configuring object storage for LokiStack](https://docs.redhat.com/en/documentation/red_hat_openshift_logging/6.4/html/installing_logging/configuring-storage-for-lokistack) — supported object storage backends and CA bundle requirements.
- [OpenShift Virtualization storage](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/virtualization/storage) — storage features and recommended storage classes for virtual machines.
- [Recommended etcd practices](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/etcd/etcd-practices) — disk and network latency targets, and how to test disks.
- [ODF: infrastructure requirements](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/planning_your_deployment/infrastructure-requirements_rhodf) — CPU, memory, and disk requirements for ODF nodes.
- [Red Hat Ecosystem Catalog](https://catalog.redhat.com/) — find certified CSI drivers and Operators for your storage array.
