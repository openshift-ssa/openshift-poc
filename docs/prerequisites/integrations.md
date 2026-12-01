# Integrations

The Configuration pages connect the cluster to systems you already run: your directory, a secret store, your PKI, vCenter, and the node BMCs. You configure them after the install, but the accounts, certificates, and firewall rules come from other teams. Request them now, alongside the DNS and firewall requests, so they are ready when the cluster is.

Skip any integration the POC does not use. Record the values in the matching table of the [prerequisites worksheet](prerequisites.docx).

## What to request

| Integration                      | Request                                                                                                                                                                                                        | From                       | Worksheet table            | Used on                                                            |
| :---                             | :---                                                                                                                                                                                                           | :---                       | :---                       | :---                                                               |
| Identity provider (LDAP or OIDC) | LDAP: a bind service account. OIDC: a registered client and its secret. Plus a group for cluster admins                                                                                                        | Directory or identity team | Identity provider          | [Identity](../configuration/identity.md)                           |
| Secret store (Vault or AWS)      | A credential that can read a POC path, and a test secret                                                                                                                                                       | Security or platform team  | Secret store               | [External Secrets](../configuration/external-secrets.md)           |
| Certificates                     | Decide on a self-signed root or a corporate intermediate CA. For a corporate CA: the intermediate certificate and key                                                                                          | PKI or security team       | Certificates               | [Certificate management](../configuration/cert-manager.md)         |
| vCenter (MTV)                    | A vCenter user with the minimum MTV privileges, and the port groups and datastores to migrate. For storage copy offload, also SSH access to the ESXi hosts, and a storage array API user from the storage team | VMware team                | Migration source (vCenter) | [Migration Toolkit for Virtualization](../configuration/mtv.md)    |
| BMCs (Fence Agents Remediation)  | A BMC account on every node that can power it off and on                                                                                                                                                       | Server team                | Host information           | [Workload availability](../configuration/workload-availability.md) |
| Additional networks              | Switch ports for the data plane bond: port channel, trunked VLANs, and MTU                                                                                                                                     | Network team               | Additional networks        | [Networking](../configuration/networking.md)                       |

## Firewall rules

Add these to the [firewall request](networking.md#requests-for-other-teams) for each integration you use. The source is every cluster node, because the pods that connect can run on any of them.

| Port     | Protocol | To                       | Purpose                                                  |
| :---     | :---     | :---                     | :---                                                     |
| 636      | TCP      | LDAP servers             | LDAPS for login and group sync                           |
| 443      | TCP      | OIDC issuer              | OpenID Connect login                                     |
| 8200     | TCP      | Vault                    | Secret store API, or 443 if Vault is behind a proxy      |
| 443      | TCP      | vCenter                  | MTV inventory and disk transfer login                    |
| 443      | TCP      | ESXi hosts               | MTV disk transfer                                        |
| 22       | TCP      | ESXi hosts               | Storage copy offload, SSH clone method                   |
| 443      | TCP      | Storage array management | Storage copy offload, array API. Check the vendor's port |
| 623, 443 | UDP, TCP | Node BMCs                | Fence Agents Remediation over IPMI or Redfish            |

If the LDAP server, OIDC issuer, or secret store uses a private CA, get the CA certificate too.

## More information

- [Understanding identity provider configuration](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/authentication_and_authorization/understanding-identity-provider) — the identity providers OpenShift supports and what each needs.
- [MTV: VMware prerequisites](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html-single/planning_your_migration_to_red_hat_openshift_virtualization/index#ref_vmware-privileges_mtv) — the vCenter privileges and network ports MTV needs.
- [Fence Agents Remediation](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/configure-rhwa_fence_agents_remediation_operator_configure) — how to configure the Operator and the BMC credentials it uses.
