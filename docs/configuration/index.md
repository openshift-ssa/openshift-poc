# Configuration

Post-installation configuration of an OpenShift 5 cluster.

## Mandatory configuration

1. [Networking](networking.md): install the NMState Operator and configure extra node networks
2. [Storage](storage.md): configure persistent storage
3. [Registry](registry.md): configure the internal OpenShift registry to use persistent storage
4. [Workload availability](workload-availability.md): install and configure the workload availability Operators

## Additional configuration

- [OpenShift MCP server](mcp-server.md): run the MCP server for Red Hat OpenShift and connect AI assistants such as Claude, Microsoft Copilot, Codex, Gemini, and Grok to the cluster
- [Identity](identity.md): add an HTPasswd break-glass user and your LDAP or OIDC directory, so you can stop using `kubeadmin`
- [Certificate management](cert-manager.md): issue and renew trusted certificates for the web console, the API, and application routes
- [External Secrets](external-secrets.md): sync secrets from an external secret store

## OpenShift Virtualization

1. [OpenShift Virtualization](virtualization.md): install and configure OpenShift Virtualization
2. [Migration Toolkit for Virtualization](mtv.md): install and configure Migration Toolkit for Virtualization
