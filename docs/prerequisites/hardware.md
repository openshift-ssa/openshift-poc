# Hardware

Size the six nodes, set their BIOS, and record each node's NIC and disk details in the [prerequisites worksheet](prerequisites.docx) before the install.

## Cluster node sizing

The values below are example values for a typical POC. Always size workers up for the targeted POC workloads. The larger, the better.

| Role          | Count | CPU^1^ | RAM   | Install disk^2^ | Secondary disk^3^ | NIC^4^     |
| :---          | ---:  | ---:   | ---:  | ---:            | ---:              | :---       |
| Control plane | 3     | 12     | 32 GB | 120 GB          | None              | 1 x 10 GbE |
| Worker        | 3     | 12     | 64 GB | 120 GB          | 1 TiB (opt)       | 1 x 10 GbE |

1. x86-64 CPUs must support x86-64-v3. OpenShift {{ ocp_version }} installs RHCOS 10, which is based on RHEL 10
2. Control plane disks must be local SSD or NVMe, not network-attached, with write speeds of at least 50 IOPS of 8KB sequentially, including fdatasync, in under 10ms
3. Worker secondary disks are local SSD or NVMe for software-defined storage (SDS), such as OpenShift Data Foundation (ODF) or Portworx. They must be empty raw block devices.
4. Each node needs at least one 10 GbE NIC. Add more NICs if you plan multiple bonds and VLANs

!!! warning "Software-defined storage needs extra worker capacity"

    If the POC uses SDS, add **16 cores and 24 GiB RAM per worker** on top of the worker sizing above to cover SDS requirements.

## BIOS settings

Set these on every node before the install. Changing them later means draining and rebooting each node.

| Setting                                       | Value                                    | Why                                                                        |
| :---                                          | :---                                     | :---                                                                       |
| Boot mode                                     | UEFI                                     | Recommended for booting the ISO through BMC virtual media                  |
| Boot order                                    | Install disk first, then virtual media   | Nodes must boot from the install disk, not the ISO, after the first reboot |
| Virtualization extensions (Intel VT-x, AMD-V) | Enabled on workers                       | Required by OpenShift Virtualization                                       |
| No-execute bit (Intel XD, AMD NX)             | Enabled on workers                       | Required by OpenShift Virtualization                                       |
| System clock                                  | Current date and time                    | Large clock skew breaks certificate checks during the install              |
| BMC                                           | Redfish or IPMI enabled, with an account | Attaches the ISO, and powers nodes on and off                              |

Use the same CPU model on all workers if the POC runs virtual machines; live migration between different CPU models can fail.

## Gather hardware details

To fill in the [prerequisites worksheet](prerequisites.docx) before the install, boot each node from a RHEL 10 ISO to read its actual NIC names, MAC addresses, and disk identifiers. Download the RHEL 10 boot ISO from the [Red Hat Customer Portal](https://access.redhat.com/downloads/content/rhel), attach it through the node's BMC virtual media, and select **Troubleshooting** > **Rescue a Red Hat Enterprise Linux system** > **Skip to shell**. Nothing is written to the node's disks.

!!! warning "Unique naming for hardware"

    With exactly identical servers, checking one node of each role is usually enough, but **MAC addresses and disk serial numbers can be unique to every node**. Do not guess or assume thinking it will save time.

```shell
ip -br link                                            # NIC names, state, and MAC addresses
lsblk -d -o NAME,SIZE,ROTA,TRAN,MODEL,SERIAL,WWN       # Disks, type, serial numbers, and WWNs
ls -l /dev/disk/by-path/ /dev/disk/by-id/              # Stable disk names
/usr/lib64/ld-linux-x86-64.so.2 --help | grep x86-64-v # CPU instruction set levels, from a RHEL 9 ISO if RHEL 10 does not boot
cat /sys/class/fc_host/host*/port_name                 # Fibre Channel HBA WWPNs, if the node has FC HBAs
```

If a node does not boot the RHEL 10 ISO, its CPU likely does not support x86-64-v3, and it cannot run OpenShift {{ ocp_version }} either. Check the CPU level with a RHEL 9 ISO and replace the node.

## More information

- [Agent-based Installer: recommended resources](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/installing_an_on-premise_cluster_with_the_agent-based_installer/preparing-to-install-with-agent-based-installer) — recommended vCPU, memory, and storage for each cluster topology.
- [Assisted Installer: resource requirements](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/prerequisites) — minimum node resources, plus extra resources for add-ons such as multicluster engine and ODF.
- [Recommended etcd practices](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/etcd/etcd-practices) — disk and network latency targets for control plane nodes, and how to test disks with fio.
- [ODF: infrastructure and resource requirements](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/planning_your_deployment/infrastructure-requirements_rhodf) — CPU and memory ODF needs per node, and minimum storage device sizes.
- [ODF: local storage device requirements](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/deploying_openshift_data_foundation_using_bare_metal_infrastructure/preparing-to-deploy-odf-baremetal_rhodf) — node and raw block device requirements for ODF on local disks.
- [Portworx Enterprise: system requirements](https://docs.portworx.com/portworx-enterprise/platform/prerequisites) — per-node CPU, memory, drive, and network requirements for PX-StoreV1 and PX-StoreV2.
- [Control plane node sizing](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/scalability_and_performance/recommended-performance-and-scalability-practices) — how control plane CPU and memory scale with node and object counts.
- [RHEL 10: recover a system with rescue mode](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/10/install-using_rescue_mode) — how to boot the installer's rescue mode and skip to a shell.
