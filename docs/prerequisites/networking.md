# Networking

The cluster needs one routable machine network for all six nodes, two virtual IP addresses (VIPs), DNS records, NTP, and outbound internet access. Request DNS and firewall changes early; they often take the longest to get approved.

- [ ] Fill in the [cluster network plan](#cluster-network-planning) and the node table
- [ ] Make the [network decisions](#decisions)
- [ ] Request [DNS records, firewall rules, and internet access](#requests-for-other-teams)
- [ ] Run the [verification checks](#verify)

## Cluster Network Planning

Fill in these tables before the install. The example values are used throughout this page.

| Item            | Example           | Notes                                                                                                  |
| :---            | :---              | :---                                                                                                   |
| Cluster name    | `poc`             | Becomes part of every cluster host name                                                                |
| Base domain     | `ocp.example.com` | The cluster domain is `<cluster_name>.<base_domain>`                                                   |
| Machine network | `10.1.0.0/24`     | Must contain all node IPs and both VIPs; cannot be changed after install                               |
| Default gateway | `10.1.0.1`        |                                                                                                        |
| VLAN ID         | `100`             | Only if node switch ports are trunked; leave blank for access ports                                    |
| API VIP         | `10.1.0.5`        | Unused address in the machine network                                                                  |
| Ingress VIP     | `10.1.0.6`        | Unused address in the machine network                                                                  |
| DNS servers     | `10.1.0.2`        | Existing servers where you can create the [DNS records](#requests-for-other-teams)                     |
| NTP servers     | `10.1.0.3`        | Reachable on UDP 123; with static IPs, nodes do not get them from DHCP, so enter them in the installer |
| Proxy           | None              | HTTP and HTTPS proxy URLs, only if outbound traffic must use a proxy                                   |

| Node      | Role          | IP address  | NIC    | MAC address         |
| :---      | :---          | :---        | :---   | :---                |
| `cp0`     | Control plane | `10.1.0.11` | `eno1` | `aa:bb:cc:dd:ee:00` |
| `cp1`     | Control plane | `10.1.0.12` | `eno1` |                     |
| `cp2`     | Control plane | `10.1.0.13` | `eno1` |                     |
| `worker0` | Worker        | `10.1.0.21` | `eno1` |                     |
| `worker1` | Worker        | `10.1.0.22` | `eno1` |                     |
| `worker2` | Worker        | `10.1.0.23` | `eno1` |                     |

Nodes can get their addresses from DHCP reservations or from static configuration in NMState format. With static addressing, both installers match each node's configuration to it by MAC address. Do not reuse node addresses for the VIPs, gateway, DNS servers, or installation host.

OpenShift also uses internal pod (`10.128.0.0/14`, host prefix `/23`) and service (`172.30.0.0/16`) networks. They are not routed outside the cluster, but they **must not overlap** with the machine network or any network the cluster needs to reach. Keep the defaults unless they overlap; you can change them only at install time.

## Decisions

| Decision        | POC recommendation                                     | Alternative                                                                                    |
| :---            | :---                                                   | :---                                                                                           |
| Switch ports    | Access ports, untagged                                 | Trunk ports: record the VLAN ID; nodes need static network configuration with a VLAN interface |
| NICs            | Single NIC, or one bond with `802.3ad` (LACP)          | `active-backup` bond if the switch has no LACP port channel                                    |
| API and ingress | VIPs managed by OpenShift (cluster-managed networking) | External layer 4 load balancer (user-managed networking)                                       |
| Outbound access | Direct internet access                                 | HTTP proxy, or a mirror registry for disconnected installs                                     |

With VIPs, all control plane nodes and both VIPs must be in the same subnet and layer 2 broadcast domain, because the VIPs fail over between nodes. Every node port must carry the machine network VLAN. VIPs are **cluster-managed networking** in the Assisted Installer and the **`baremetal` platform** in the Agent-based Installer.

??? info "External load balancer"

    Use **user-managed networking** in the Assisted Installer or the **`none` platform** in the Agent-based Installer. This is also required if nodes span multiple subnets. The load balancer must be layer 4 (TCP) and in place before the install:

    | Front-end port | Back-end pool       | Health check    |
    | :---           | :---                | :---            |
    | 6443           | Control plane nodes | HTTPS `/readyz` |
    | 22623          | Control plane nodes | TCP             |
    | 443            | Worker nodes        | TCP             |
    | 80             | Worker nodes        | TCP             |

    Point the `api` and `api-int` records at the load balancer for ports 6443 and 22623, and the `*.apps` record at it for ports 443 and 80.

??? warning "MTU and storage"

    If a storage array or storage VLAN uses jumbo frames (MTU 9000), the node interface that carries storage traffic must also use MTU 9000 end to end. Either run storage on the same bond at MTU 1500 without jumbo frames on the array, or give storage a dedicated interface or VLAN at MTU 9000.

??? info "Production: multiple bonds and VLANs"

    Production clusters with OpenShift Virtualization usually separate traffic across two bonds, with the machine network on its own VLAN. It is not needed for a POC. The VLANs on `bond1` are configured after the install.

    | Bond    | Purpose                    | Mode      | MTU  | Switch port     |
    | :---    | :---                       | :---      | ---: | :---            |
    | `bond0` | Machine network            | `802.3ad` | 1500 | Access or trunk |
    | `bond1` | Data plane, multiple VLANs | `802.3ad` | 9000 | Trunk           |

    | VLAN on `bond1` | Purpose                 | MTU  |
    | :---            | :---                    | ---: |
    | 100             | Virtual machine traffic | 9000 |
    | 200             | Storage                 | 9000 |
    | 300             | Live migration          | 9000 |

## Requests for other teams

=== "DNS"

    Create these records before you install. In each name, replace `<cluster>` with the cluster name and `<domain>` with the base domain.

    | Record                       | Type       | Points to      | Example                                          |
    | :---                         | :---       | :---           | :---                                             |
    | `api.<cluster>.<domain>`     | A and PTR  | API VIP        | `api.poc.example.com`                            |
    | `api-int.<cluster>.<domain>` | A and PTR  | API VIP        | `api-int.poc.example.com`                        |
    | `*.apps.<cluster>.<domain>`  | Wildcard A | Ingress VIP    | `*.apps.poc.example.com`                         |
    | `<node>.<cluster>.<domain>`  | A and PTR  | Each node's IP | `cp0.poc.example.com`, `worker0.poc.example.com` |

    - Do not create a wildcard for the whole cluster domain, such as `*.poc.example.com`. The installation does not proceed if one exists.
    - PTR records let nodes get their host names from DNS. Without a PTR record or a DHCP-provided host name, the Assisted Installer names each node after its MAC address.
    - The Assisted Installer can finish a cluster-managed networking install before external DNS exists, but you still need the records to reach the cluster. Create them up front.

=== "Firewall"

    Open these ports for traffic that crosses a firewall:

    | Port  | Protocol | From                     | To              | Purpose                                    |
    | :---  | :---     | :---                     | :---            | :---                                       |
    | 6443  | TCP      | Users, installation host | API VIP         | Kubernetes API and `oc`                    |
    | 443   | TCP      | Users                    | Ingress VIP     | Web console and application routes (HTTPS) |
    | 80    | TCP      | Users                    | Ingress VIP     | Application routes (HTTP)                  |
    | 22623 | TCP      | Nodes                    | API VIP         | Machine Config Server (TLS)                |
    | 22624 | TCP      | Nodes                    | API VIP         | Machine Config Server (non-TLS)            |
    | 8090  | TCP      | All nodes                | Rendezvous host | Agent-based Installer only, during install |
    | 123   | UDP      | Nodes                    | NTP servers     | Time synchronization                       |
    | 53    | TCP/UDP  | Nodes                    | DNS servers     | Name resolution                            |
    | 443   | TCP      | Installation host        | Node BMCs       | Redfish virtual media for booting the ISO  |
    | 623   | UDP      | Installation host        | Node BMCs       | IPMI power control, if used                |

    Allow all traffic between the cluster nodes if you can.

    ??? info "Node-to-node ports, if traffic between nodes is filtered"

        The [network flow matrix](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installation_configuration/configuring-firewall) has the complete list.

        | Port        | Protocol | Between                    | Purpose                                    |
        | :---        | :---     | :---                       | :---                                       |
        | 2379–2380   | TCP      | Control plane nodes        | etcd                                       |
        | 6443        | TCP      | All nodes to control plane | Kubernetes API                             |
        | 22623–22624 | TCP      | All nodes to control plane | Machine Config Server                      |
        | 10250–10259 | TCP      | All nodes                  | Kubelet, scheduler, and controller manager |
        | 9000–9999   | TCP/UDP  | All nodes                  | Host-level services, such as node metrics  |
        | 6081        | UDP      | All nodes                  | Geneve overlay (OVN-Kubernetes)            |
        | 1936        | TCP      | All nodes to workers       | Ingress router health checks and metrics   |
        | 30000–32767 | TCP/UDP  | All nodes                  | NodePort services, only if you use them    |
        | 500, 4500   | UDP      | All nodes                  | IPsec, only if you enable OVN IPsec        |
        | ESP         | IP       | All nodes                  | IPsec, only if you enable OVN IPsec        |
        | ICMP        | IP       | All nodes                  | Network reachability tests                 |

    ??? info "Storage protocol ports, if you use an external array"

        | Port | Protocol | Used for                           |
        | :--- | :---     | :---                               |
        | 3260 | TCP      | iSCSI                              |
        | 4420 | TCP      | NVMe over TCP                      |
        | 2049 | TCP/UDP  | NFS                                |
        | 111  | TCP/UDP  | NFS rpcbind, if the array needs it |

        Fibre Channel does not use Ethernet ports; configure zoning on the FC fabric instead.

=== "Internet access"

    The nodes and the installation host need outbound HTTPS (443) to these hosts:

    | Host                                       | Used for                                                  |
    | :---                                       | :---                                                      |
    | `registry.redhat.io`                       | Red Hat container images, including Operators             |
    | `registry.access.redhat.com`               | Red Hat container images, such as UBI                     |
    | `registry.connect.redhat.com`              | Third-party certified Operator images                     |
    | `access.redhat.com`                        | Signature store for verifying container images            |
    | `quay.io`                                  | OpenShift release images                                  |
    | `*.quay.io`                                | Image content delivery for `quay.io`                      |
    | `quayio-production-s3.s3.amazonaws.com`    | Quay image content in AWS                                 |
    | `mirror.openshift.com`                     | Client downloads, install content, and release signatures |
    | `rhcos.mirror.openshift.com`               | Red Hat Enterprise Linux CoreOS (RHCOS) images            |
    | `storage.googleapis.com/openshift-release` | Release image signatures                                  |
    | `api.openshift.com`                        | Update information and the Assisted Installer API         |
    | `console.redhat.com`                       | Red Hat Hybrid Cloud Console and the Assisted Installer   |
    | `sso.redhat.com`                           | Red Hat account login                                     |

    The Assisted Installer needs internet access, so a disconnected POC must use the Agent-based Installer with a mirror registry.

    ??? info "Telemetry, cluster routes, and firewalls without wildcards"

        Unless you disable Telemetry, also allow `cert-api.access.redhat.com`, `api.access.redhat.com`, and `infogw.api.openshift.com`.

        If traffic from the nodes to the cluster's own routes passes through the firewall or proxy, allow `*.apps.<cluster>.<domain>` for Operator health checks.

        If the firewall does not allow wildcards, list `cdn.quay.io` and `cdn01.quay.io` through `cdn06.quay.io` instead of `*.quay.io`. Instead of `*.apps`, list `oauth-openshift`, `console-openshift-console`, and `canary-openshift-ingress-canary` under `.apps.<cluster>.<domain>`.

=== "Proxy"

    Only if outbound traffic must use an HTTP proxy. Gather the HTTP and HTTPS proxy URLs and a `noProxy` list. The installer adds the machine, pod, and service networks to `noProxy` automatically; add the base domain, other internal networks, and any addresses outside the machine network. A typical list for the example values:

    | Entry                    | Reason                                 |
    | :---                     | :---                                   |
    | `.ocp.example.com`       | Internal domain, including the cluster |
    | `10.1.0.0/24`            | Machine network                        |
    | `10.128.0.0/14`          | Pod network                            |
    | `172.30.0.0/16`          | Service network                        |
    | `localhost`, `127.0.0.1` | Loopback                               |
    | `.cluster.local`, `.svc` | In-cluster DNS names                   |

    ??? info "TLS-intercepting proxy"

        Some proxies decrypt and re-sign HTTPS traffic with an internal certificate authority (CA). If yours does, the nodes must trust that CA, or image pulls from Red Hat registries fail during the install. The [verification checks](#verify) show whether this applies.

        Get the root and any intermediate CA certificates from your security or network team. The installer needs them as one PEM file (Base64 text between `-----BEGIN CERTIFICATE-----` and `-----END CERTIFICATE-----` lines), which you provide as the additional trust bundle:

        ```shell
        openssl x509 -in proxy-ca.der -inform DER -out proxy-ca.pem             # DER to PEM
        openssl pkcs7 -in proxy-ca.p7b -inform DER -print_certs -out proxy-ca.pem # PKCS #7 to PEM
        cat intermediate-ca.pem root-ca.pem > proxy-ca-bundle.pem
        curl --cacert proxy-ca-bundle.pem -sI https://quay.io | head -1           # verify trust
        ```

## Verify

Run these from the installation host, or another machine on the machine network, once the requests are done:

```shell
# DNS: each name returns the expected VIP, and the PTR lookup returns the node name
dig +short api.poc.example.com
dig +short api-int.poc.example.com
dig +short test.apps.poc.example.com
dig +short -x 10.1.0.11

# Internet access: each host prints an HTTP status code, not 000
for host in console.redhat.com quay.io registry.redhat.io mirror.openshift.com; do
  echo "${host}: $(curl -s -o /dev/null -w '%{http_code}' https://${host})"
done

# TLS interception: a public CA issuer is expected; an internal CA means you need a trust bundle
openssl s_client -connect quay.io:443 </dev/null 2>/dev/null | openssl x509 -noout -issuer
```

## More information

- [Assisted Installer: networking requirements](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/prerequisites) — ports, DNS records, and example BIND zone files for Assisted Installer clusters.
- [Agent-based Installer: preparing to install](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/preparing-to-install-with-agent-based-installer) — rendezvous host ports, `none` platform DNS records, and load balancer requirements.
- [CIDR range definitions](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/networking_overview/cidr-range-definitions) — default and reserved internal network ranges and how they must not overlap.
- [Configuring your firewall](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installation_configuration/configuring-firewall) — the full list of URLs the cluster needs for installation, updates, and Telemetry.
- [Configuring the cluster-wide proxy](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/configuring_network_settings/enable-cluster-wide-proxy) — proxy settings, `noProxy` behavior, and trust bundles.
- [Red Hat OpenShift Network Calculator](https://access.redhat.com/labs/ocpnc/) — helps size pod and service networks before install.
