# Add a worker node

Add a worker to the running cluster by booting it from a node ISO that `oc adm node-image` builds from the cluster's own configuration. The same steps work for clusters installed with the Assisted Installer and the Agent-based Installer. Adding a node shows that the cluster scales without a reinstall or downtime.

This page adds `worker3` with the static address `10.1.0.24`. Use your own values from the [prerequisites worksheet](../prerequisites/prerequisites.docx).

## Before you start

- The new server meets the worker requirements on the [Hardware](../prerequisites/hardware.md) page, with the same BIOS settings as the other workers, such as virtualization extensions for OpenShift Virtualization.
- You have the server's NIC names, MAC addresses, and install disk serial number. Record them in a new worker table in the [prerequisites worksheet](../prerequisites/prerequisites.docx).
- The node's address is in the machine network and unused, and its `A` and `PTR` records exist, such as `worker3.poc.ocp.example.com`. See [DNS](../prerequisites/networking.md#requests-for-other-teams).
- The switch ports match the other workers: the machine network, and any port channel and data plane VLANs.
- On the installation host: `oc` at the cluster's version, `rsync`, the pull secret at `~/poc/pull-secret.txt`, and `KUBECONFIG` set to a cluster admin.

    ```shell
    sudo dnf install -y rsync
    oc get clusterversion    # note the version
    oc version --client      # the same version or newer
    ```

## 1. Describe the node

Create a working directory and a `nodes-config.yaml` file. The format is the same as the `hosts` section of `agent-config.yaml`. Everything you leave out, such as the SSH key and the cluster's network settings, comes from the cluster. Pick the tab that matches the other workers.

```shell
mkdir -p ~/poc/worker3 && cd ~/poc/worker3
```

=== "No bond"

    ```yaml
    hosts:
      - hostname: worker3
        interfaces:
          - name: eno1
            macAddress: aa:bb:cc:dd:ee:30
        rootDeviceHints:
          serialNumber: <install_disk_serial>
        networkConfig:
          interfaces:
            - name: eno1
              type: ethernet
              state: up
              mac-address: aa:bb:cc:dd:ee:30
              ipv4:
                enabled: true
                dhcp: false
                address:
                  - ip: 10.1.0.24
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
    ```

=== "Use bond"

    ```yaml
    hosts:
      - hostname: worker3
        interfaces:
          - name: eno1
            macAddress: aa:bb:cc:dd:ee:30
          - name: eno2
            macAddress: aa:bb:cc:dd:ee:31
        rootDeviceHints:
          serialNumber: <install_disk_serial>
        networkConfig:
          interfaces:
            - name: bond0
              type: bond
              state: up
              mac-address: aa:bb:cc:dd:ee:30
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
                  - ip: 10.1.0.24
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
    ```

| Field             | Value                                                                                                                                                 |
| :---              | :---                                                                                                                                                  |
| `hostname`        | The short host name. It must match the DNS record                                                                                                     |
| `interfaces`      | Each NIC's name and MAC address. The installer matches the configuration to the server by MAC address                                                 |
| `rootDeviceHints` | The install disk, by `serialNumber`, `wwn` (use `ID_WWN_WITH_EXTENSION` if `udevadm info` shows it), or `deviceName` with a `/dev/disk/by-path/` link |
| `networkConfig`   | The node's static IP address, DNS servers, and default route, in NMState format                                                                       |

To add several workers at once, add one entry per node under `hosts`.

## 2. Create the node ISO

The command reads the cluster's configuration, pulls the matching release image with your pull secret, and writes `node.x86_64.iso` to the working directory:

```shell
oc adm node-image create --dir=. --registry-config=${HOME}/poc/pull-secret.txt
ls -lh node.x86_64.iso
```

## 3. Boot the node

Attach `node.x86_64.iso` to the server's BMC as virtual media, set a one-time boot from the virtual CD, and power on the server. As on the [Assisted Installer](../installation/assisted-installer.md#4-host-discovery) page, serve the ISO from a machine on the same network as the nodes, such as the installation host, not from a laptop over a remote connection.

The node runs preflight checks, writes RHCOS to the install disk, and reboots. With a one-time virtual media boot, it then starts from the install disk.

## 4. Monitor the node and approve its certificates

`oc adm node-image monitor` reports the preflight checks, the install, and the node's certificate signing requests (CSRs):

```shell
oc adm node-image monitor --ip-addresses 10.1.0.24
```

The node joins after you approve two rounds of CSRs: one for the kubelet client certificate, then one for the kubelet serving certificate a minute later. Approve them when the monitor shows them, or check yourself. The monitor does not show CSRs if the node's PTR record is missing:

{% raw %}
```shell
oc get csr | grep Pending
oc get csr -o go-template='{{range .items}}{{if not .status}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}' | xargs -r oc adm certificate approve
```
{% endraw %}

Run both commands again after a minute for the second round. Approve only CSRs you expect; each pending CSR asks for access to the cluster.

## 5. Verify the node

```shell
oc get nodes                  # worker3 Ready, role worker
oc get mcp worker             # MACHINECOUNT and READYMACHINECOUNT both 4
oc describe node worker3 | grep -A6 Allocatable
```

The node gets every cluster-wide setting automatically, including machine configs for the worker role. Workloads start landing on it as new pods are scheduled; running pods do not move by themselves.

## 6. Configure the node like the other workers

Some configuration targets nodes by name and must be added for the new node:

| If you configured                                                        | Do this for the new node                                                                                                                                                        |
| :---                                                                     | :---                                                                                                                                                                            |
| Node network policies with IP addresses, such as the storage VLAN        | Copy the worker's policy from [Networking](../configuration/networking.md), and change the name, the `kubernetes.io/hostname` selector, and the IP address, such as `10.2.0.24` |
| Node network policies without IP addresses, such as `br1` on all workers | Nothing. Policies that select `node-role.kubernetes.io/worker` apply to the new node automatically                                                                              |
| OpenShift Data Foundation                                                | Optional. Label the node with `cluster.ocs.openshift.io/openshift-storage=""` and add capacity, as described in the ODF scaling guide                                           |
| Workload availability and OpenShift Virtualization                       | Nothing. Health checks and VM scheduling select workers by role                                                                                                                 |

```shell
oc get nncp                   # a new policy for worker3 shows Available
oc get nnce | grep worker3
```

!!! info "Add the node from the Hybrid Cloud Console instead"

    For a cluster installed with the Assisted Installer, you can also add a node from the Hybrid Cloud Console: open the cluster, click **Add hosts**, enter the host's static network configuration as in [Assisted Installer step 2](../installation/assisted-installer.md#2-static-network-configurations), download the discovery ISO, boot the server, set its role to **Worker**, and start the install. Approve the CSRs as in step 4. See [Expanding the cluster](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/expanding-the-cluster).

Nodes added either way are not part of a machine set. To remove one later, drain it, delete the node with `oc delete node`, and power off the server.

## Troubleshooting

| Symptom                                                   | Check                                                                                                                            |
| :---                                                      | :---                                                                                                                             |
| `oc adm node-image create` fails to pull the release      | Check the pull secret path. For a disconnected cluster, the release must be in the mirror registry                               |
| `oc adm node-image create` fails to copy files            | Install `rsync` on the installation host                                                                                         |
| The monitor shows failed preflight checks                 | Read the message. Common causes are a wrong MAC address, no route to the API VIP, DNS that does not resolve, or no NTP           |
| The node installs on the wrong disk, or fails to find one | Check `rootDeviceHints`. Boot the server from a RHEL ISO and run `lsblk -o NAME,SERIAL,SIZE` to read the serial number           |
| No CSRs appear                                            | The node cannot reach `api-int` on port 6443 or the Machine Config Server on 22623. Check the BMC console, the firewall, and DNS |
| The node is `NotReady` after joining                      | Run `oc describe node worker3` and read the conditions. Check that the second round of CSRs is approved                          |
| The node boots the ISO again after installing             | Eject the virtual media and set the boot order to the install disk                                                               |

## More information

- [Adding worker nodes to an on-premise cluster](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/nodes/working-with-nodes#adding-node-iso) — every `nodes-config.yaml` parameter and `oc adm node-image` flag, including PXE assets and adding a single node with flags.
- [Expanding the cluster](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/expanding-the-cluster) — adding hosts to an Assisted Installer cluster from the Hybrid Cloud Console or the API.
- [Scaling storage of an ODF cluster](https://docs.redhat.com/en/documentation/red_hat_openshift_data_foundation/5.0/html/scaling_storage/index) — adding capacity and nodes to OpenShift Data Foundation.
