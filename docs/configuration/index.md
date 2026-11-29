# Configuration

Post-installation configuration of an OpenShift 5 cluster.

## Mandatory configuration, in order

1. [Networking](networking.md): install the NMState Operator and configure extra node networks, such as a data plane bond with VLANs
2. [Storage](storage.md): configure persistent storage
3. [Registry](registry.md): configure internal OpenShift registry to use persistent storage

## OpenShift Virtualization

1. [Workload availability](workload-availability.md): install and configure the workload availability Operators
2. [OpenShift Virtualization](virtualization.md): install and configure OpenShift Virtualization
3. [Migration Toolkit for Virtualization](mtv.md): install and configure Migration Toolkit for Virtualization

