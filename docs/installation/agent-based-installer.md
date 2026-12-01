# Agent-based Installer

The Agent-based Installer runs entirely on the installation host. You describe the cluster in two files, `install-config.yaml` and `agent-config.yaml`, build a bootable agent ISO from them, and boot every node from it. One control plane node, the rendezvous host, runs the installation service and coordinates the others. It works with or without internet access, so use it for disconnected POCs.

## Before you start

- Complete every page in the [Prerequisites](../prerequisites/index.md) section and fill in the [prerequisites worksheet](../prerequisites/prerequisites.docx). The configuration files use its values.
- The DNS records, firewall rules, and internet access requests are done, and the [verification checks](../prerequisites/networking.md#verify) pass. All nodes must reach the rendezvous host on TCP 8090 during the install.
- The installation host has `oc`, `openshift-install`, and `nmstatectl`, installed as described on the [Installation host](../prerequisites/installation-host.md) page. The `openshift-install` version decides the OpenShift version that gets installed.
- You can reach each node's BMC to attach virtual media and power it on.

Download your pull secret from the [Hybrid Cloud Console](https://console.redhat.com/openshift/install/pull-secret) and save it as `~/poc/pull-secret.txt`. Create an SSH key so you can log in to the nodes as `core`:

```shell
mkdir -p ~/poc
ssh-keygen -t ed25519 -N '' -f ~/.ssh/ocp-poc
```

## 1. Create install-config.yaml

`install-config.yaml` holds the cluster-wide settings. Create it in a working directory; the example uses the values from the [Networking](../prerequisites/networking.md) page.

```shell
mkdir -p ~/poc/install && cd ~/poc/install

cat << EOF > install-config.yaml
apiVersion: v1
baseDomain: ocp.example.com
metadata:
  name: poc
controlPlane:
  name: master
  replicas: 3
  architecture: amd64
compute:
- name: worker
  replicas: 3
  architecture: amd64
networking:
  networkType: OVNKubernetes
  machineNetwork:
  - cidr: 10.1.0.0/24
  clusterNetwork:
  - cidr: 10.128.0.0/14
    hostPrefix: 23
  serviceNetwork:
  - 172.30.0.0/16
platform:
  baremetal:
    apiVIPs:
    - 10.1.0.5
    ingressVIPs:
    - 10.1.0.6
pullSecret: '$(cat ~/poc/pull-secret.txt)'
sshKey: '$(cat ~/.ssh/ocp-poc.pub)'
EOF
```

| Field                            | Value                                                                                |
| :---                             | :---                                                                                 |
| `baseDomain`                     | Base domain from the worksheet                                                       |
| `metadata.name`                  | Cluster name from the worksheet                                                      |
| `controlPlane.replicas`          | `3`                                                                                  |
| `compute.replicas`               | `3`. The installer waits for this many workers to boot before it starts              |
| `networking.machineNetwork`      | Machine network from the worksheet. Must not overlap Podman's default `10.88.0.0/16` |
| `networking.clusterNetwork`      | Pod network. Keep the default unless it overlaps one of your networks                |
| `networking.serviceNetwork`      | Service network. Keep the default unless it overlaps one of your networks            |
| `platform.baremetal.apiVIPs`     | API VIP from the worksheet                                                           |
| `platform.baremetal.ingressVIPs` | Ingress VIP from the worksheet                                                       |
| `pullSecret`                     | Contents of the pull secret file                                                     |
| `sshKey`                         | Contents of the SSH public key                                                       |

??? info "Proxy"

    If outbound traffic must use a proxy, add a `proxy` section with the values from the worksheet. If the proxy intercepts TLS, also add its CA bundle as `additionalTrustBundle`.

    ```yaml
    proxy:
      httpProxy: http://proxy.example.com:3128
      httpsProxy: http://proxy.example.com:3128
      noProxy: .ocp.example.com,10.1.0.0/24,10.128.0.0/14,172.30.0.0/16
    additionalTrustBundle: |
      -----BEGIN CERTIFICATE-----
      ...
      -----END CERTIFICATE-----
    ```

??? info "Disconnected install with a mirror registry"

    Mirror the release images to your registry first, then add two fields to `install-config.yaml`:

    - `imageContentSources`: copy it from the output of the mirroring command.
    - `additionalTrustBundle`: the CA certificate of the mirror registry, in PEM format.

    The [mirroring chapter](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/understanding-disconnected-installation-mirroring) covers both.

## 2. Create agent-config.yaml

`agent-config.yaml` holds the per-node settings: host name, role, install disk, and static network configuration in NMState format. Add one entry under `hosts` for each of the six nodes. The installer matches each entry to a node by MAC address.

| Field                  | Value                                                                                                                            |
| :---                   | :---                                                                                                                             |
| `rendezvousIP`         | IP address of one control plane node, such as `cp0`. It must have the `master` role                                              |
| `additionalNTPSources` | NTP servers from the worksheet, such as `10.1.0.3`. Nodes with static IP addresses do not get NTP servers from DHCP              |
| `hostname`             | Node host name from the worksheet                                                                                                |
| `role`                 | `master` for control plane nodes, `worker` for workers                                                                           |
| `interfaces`           | Each NIC the configuration uses: the name you refer to it by, and its MAC address                                                |
| `rootDeviceHints`      | The install disk, by `serialNumber` or by `deviceName` with a `/dev/disk/by-path/` link. WWN vendor extensions are not supported |
| `networkConfig`        | The node's static IP address, DNS servers, and default route                                                                     |

=== "No bond"

    ```yaml
    apiVersion: v1beta1
    kind: AgentConfig
    metadata:
      name: poc
    rendezvousIP: 10.1.0.11
    additionalNTPSources:
      - 10.1.0.3
    hosts:
      - hostname: cp0
        role: master
        interfaces:
          - name: eno1
            macAddress: aa:bb:cc:dd:ee:00
        rootDeviceHints:
          serialNumber: <install_disk_serial>
        networkConfig:
          interfaces:
            - name: eno1
              type: ethernet
              state: up
              mac-address: aa:bb:cc:dd:ee:00
              ipv4:
                enabled: true
                dhcp: false
                address:
                  - ip: 10.1.0.11
                    prefix-length: 24
              ipv6:
                enabled: false
          dns-resolver:
            config:
              server:
                - 10.1.0.2
          routes:
            config:
              - destination: 0.0.0.0/0
                next-hop-address: 10.1.0.1
                next-hop-interface: eno1
                table-id: 254
      # Repeat the entry for cp1, cp2, worker0, worker1, and worker2
    ```

=== "Use bond"

    ```yaml
    apiVersion: v1beta1
    kind: AgentConfig
    metadata:
      name: poc
    rendezvousIP: 10.1.0.11
    additionalNTPSources:
      - 10.1.0.3
    hosts:
      - hostname: cp0
        role: master
        interfaces:
          - name: eno1
            macAddress: aa:bb:cc:dd:ee:00
          - name: eno2
            macAddress: aa:bb:cc:dd:ee:01
        rootDeviceHints:
          serialNumber: <install_disk_serial>
        networkConfig:
          interfaces:
            - name: bond0
              type: bond
              state: up
              mac-address: aa:bb:cc:dd:ee:00
              link-aggregation:
                mode: 802.3ad
                options:
                  miimon: "150"
                port:
                  - eno1
                  - eno2
              ipv4:
                enabled: true
                dhcp: false
                address:
                  - ip: 10.1.0.11
                    prefix-length: 24
              ipv6:
                enabled: false
          dns-resolver:
            config:
              server:
                - 10.1.0.2
          routes:
            config:
              - destination: 0.0.0.0/0
                next-hop-address: 10.1.0.1
                next-hop-interface: bond0
                table-id: 254
      # Repeat the entry for cp1, cp2, worker0, worker1, and worker2
    ```

    Use `active-backup` instead of `802.3ad` if the switch has no LACP port channel. If the switch ports are trunks, put the IP address on a VLAN interface on top of the bond, such as `bond0.10`, as in the [bond and VLAN example](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/preparing-to-install-with-agent-based-installer).

## 3. Create the agent ISO

The installer deletes `install-config.yaml` and `agent-config.yaml` when it creates the ISO. Copy them first, and commit them to Git if you keep the install files under version control.

```shell
cd ~/poc
cp install/install-config.yaml install/agent-config.yaml .
openshift-install agent create image --dir install --log-level=info
```

The installer checks both files, validates each node's network configuration with `nmstatectl`, and writes `install/agent.x86_64.iso`. Fix any validation error, restore the files from your copies, and run the command again.

## 4. Boot the nodes

Boot every node from `agent.x86_64.iso` through its BMC: attach the ISO as virtual media, set a one-time boot from the virtual CD, and power on the node.

!!! warning "Serve the ISO from the same network as the nodes"

    Host the ISO on a machine on the same network as the nodes, such as the installation host, and attach it to each BMC from there. Do not attach it from your laptop through the BMC web console over a remote connection. The BMC streams the ISO over that connection while the node boots, and a slow or unstable link can cause the node to boot slowly, fail to load the image, or drop the virtual media partway through the install.

Each node's console shows the agent console application, which checks that the node can pull the release image. If the check passes, let it time out and the install continues. If it fails, the application lists the errors and lets you fix the network settings with **Configure network**; select **Quit** when the check passes.

After the first reboot, each node must boot from its installation disk, not the ISO. A one-time virtual media boot handles this. If a node boots the ISO again, eject the virtual media and set the boot order to the installation disk.

## 5. Monitor the install

Run these from `~/poc` on the installation host. The first command returns when the rendezvous host has bootstrapped the control plane and rebooted; the second returns when the cluster is installed.

```shell
openshift-install agent wait-for bootstrap-complete --dir install --log-level=info
openshift-install agent wait-for install-complete --dir install --log-level=info
```

When the install finishes, the output shows the web console URL and where to find the credentials.

## 6. Access the cluster

The installer writes the credentials to `install/auth/`. Keep this directory safe and out of Git.

```shell
export KUBECONFIG=~/poc/install/auth/kubeconfig
cat ~/poc/install/auth/kubeadmin-password

oc get nodes              # 3 control plane and 3 worker nodes, all Ready
oc get clusterversion     # Available is True
oc get clusteroperators   # every Operator Available, none Degraded
```

Open the web console URL, log in as `kubeadmin`, and bookmark it. Next, configure an [identity provider](../configuration/identity.md) so you can stop using `kubeadmin`.

## Troubleshooting

| Symptom                                           | Check                                                                                                                     |
| :---                                              | :---                                                                                                                      |
| `agent create image` fails                        | Read the validation error. Common causes: a missing or duplicate MAC address, an invalid `role`, or NMState errors        |
| The release image pull check fails on a node      | The node cannot reach the registry: check DNS, the default route, the proxy, and the firewall                             |
| Nodes do not join, or bootstrap does not progress | Check that every node reaches the rendezvous host on TCP 8090, and that the rendezvous IP belongs to a control plane node |
| A node boots the ISO after installing             | Fix the boot order; see [Boot the nodes](#4-boot-the-nodes)                                                               |

??? info "Gather logs for a support case"

    ```shell
    # If bootstrap fails, collect logs from the rendezvous host
    openshift-install agent wait-for bootstrap-complete --dir install --log-level=debug
    ssh -i ~/.ssh/ocp-poc core@10.1.0.11 agent-gather -O > agent-gather.tar.xz

    # If bootstrap completes but the install fails
    openshift-install agent wait-for install-complete --dir install --log-level=debug
    export KUBECONFIG=~/poc/install/auth/kubeconfig
    oc adm must-gather
    ```

    Attach the output and the installation directory, without the `auth` directory, to the support case.

## More information

- [Preparing to install with the Agent-based Installer](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/preparing-to-install-with-agent-based-installer) — host roles, root device hints, rendezvous host ports, and bond and VLAN examples.
- [Installing a cluster with customizations](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/installing-with-agent-based-installer) — the full install procedure, extra manifests, disk encryption, and MTU settings.
- [Installation configuration parameters](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/installation-config-parameters-agent) — every field in `install-config.yaml` and `agent-config.yaml`.
- [Mirroring for a disconnected installation](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/installing_an_on-premise_cluster_with_the_agent-based_installer/understanding-disconnected-installation-mirroring) — mirroring release images and configuring the installer to use them.
- [Configuring the cluster-wide proxy](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/configuring_network_settings/enable-cluster-wide-proxy) — proxy settings, `noProxy` behavior, and trust bundles.
- [NMState example policy configurations](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/kubernetes_nmstate/k8s-nmstate-updating-node-network-config#virt-nmstate-example-policy-configurations_k8s-nmstate-updating-node-network-config) — NMState syntax for Ethernet, bond, VLAN, and bridge interfaces; `networkConfig` in `agent-config.yaml` uses the same format.
