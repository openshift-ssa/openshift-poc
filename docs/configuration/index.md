# Configuration

Post-installation configuration of an OpenShift 5 cluster.

## Mandatory Configuration

1. [Networking](networking.md): install the NMState Operator and configure extra node networks
2. [Storage](storage.md): configure persistent storage
3. [Registry](registry.md): configure internal OpenShift registry to use persistent storage

## OpenShift Virtualization

1. [Workload Availability](workload-availability.md): install and configure the workload availability Operators
2. [OpenShift Virtualization](virtualization.md): install and configure OpenShift Virtualization
3. [Migration Toolkit for Virtualization](mtv.md): install and configure Migration Toolkit for Virtualization

## Additional Configuration

* [Identity Providers](identity.md): configure OAuth
* [External Secrets Operator](external-secrets.md): sync secrets from an external secret store
* [Certificate Management](cert-manager.md): issue and renew trusted certificates for the web console, the API, and application routes

