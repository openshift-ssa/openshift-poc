# Hardware

The values below are example values for a typical POC. Always size workers up for the targeted POC workloads.

| Role          | Count | CPU^1^ | RAM   | Install Disk^2^ | Secondary Disk^3^ | NIC^4^     |
| :---          | ---:  | ---:   | ---:  | ---:            | ---:              | :---       |
| Control plane | 3     | 12     | 32 GB | 120 GB          | None              | 1 x 10 GbE |
| Worker        | 3     | 12     | 64 GB | 120 GB          | 1 TiB (opt)       | 1 x 10 GbE |

1. x86-64 CPUs must support x86-64-v2
2. Control plane disks must be local SSD or NVMe, not network-attached, with write speeds of at least 50 IOPS of 8KB sequentially, including fdatasync, in under 10ms
3. Worker secondary disks are local SSD or NVMe for software-defined storage (SDS), such as OpenShift Data Foundation (ODF) or Portworx. They must be empty raw block devices.
4. Minimum of 1 x 10 GbE NIC per node is needed. We can support as many NICs as desired to support multiple bonds and vlan configurations

!!! warning "Software-defined storage needs extra worker capacity"

    If the POC uses SDS, add **16 cores and 24 GiB RAM per worker** on top of the worker sizing above to cover SDS requirements.

!!! question "Do I need an installation host?"

    No, as long as the computer you are working from can install the tools listed in [Installation Host](installation-host.md) without opening tickets (oc, openshift-install, nmstatectl, git, podman, and related utilities). Optional day-2 tools such as helm, kustomize, or istioctl are only needed for specific workloads. We highly recommend a centralized installation host so work does not stop if a laptop is unavailable.

## More information

- [Agent-based Installer: recommended resources](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/preparing-to-install-with-agent-based-installer) — recommended vCPU, memory, and storage for each cluster topology.
- [Assisted Installer: resource requirements](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/prerequisites) — minimum node resources, plus extra resources for add-ons such as multicluster engine and ODF.
- [Recommended etcd practices](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/etcd/etcd-practices) — disk and network latency targets for control plane nodes, and how to test disks with fio.
- [ODF: infrastructure and resource requirements](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/planning_your_deployment/infrastructure-requirements_rhodf) — CPU and memory ODF needs per node, and minimum storage device sizes.
- [ODF: local storage device requirements](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/deploying_openshift_data_foundation_using_bare_metal_infrastructure/preparing-to-deploy-odf-baremetal_rhodf) — node and raw block device requirements for ODF on local disks.
- [Portworx Enterprise: system requirements](https://docs.portworx.com/portworx-enterprise/platform/prerequisites) — per-node CPU, memory, drive, and network requirements for PX-StoreV1 and PX-StoreV2.
- [Control plane node sizing](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/scalability_and_performance/recommended-performance-and-scalability-practices) — how control plane CPU and memory scale with node and object counts.
