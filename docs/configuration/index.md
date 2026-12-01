# Configuration

Post-installation configuration of an OpenShift 5 cluster.

## Mandatory configuration

1. [Identity](identity.md): add an HTPasswd break-glass user and your LDAP or OIDC directory, so you can stop using `kubeadmin`
2. [Networking](networking.md): install the NMState Operator and configure extra node networks
3. [Storage](storage.md): configure persistent storage
4. [Registry](registry.md): configure the internal OpenShift registry to use persistent storage

## OpenShift Virtualization

1. [Workload availability](workload-availability.md): install and configure the workload availability Operators
2. [OpenShift Virtualization](virtualization.md): install and configure OpenShift Virtualization
3. [Migration Toolkit for Virtualization](mtv.md): install and configure Migration Toolkit for Virtualization

## Additional configuration

- [Certificate management](cert-manager.md): issue and renew trusted certificates for the web console, the API, and application routes
- [External Secrets](external-secrets.md): sync secrets from an external secret store

