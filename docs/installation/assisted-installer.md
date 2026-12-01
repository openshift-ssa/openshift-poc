# Assisted Installer

The Assisted Installer runs in the Red Hat Hybrid Cloud Console. You create the cluster in a web wizard, boot each node from a discovery ISO, and the installer validates the hardware and network before it installs. The nodes need internet access for the whole install.

## Before you start

- Complete every page in the [Prerequisites](../prerequisites/index.md) section and fill in the [prerequisites worksheet](../prerequisites/prerequisites.docx). The wizard asks for the values in the order below.
- The DNS records, firewall rules, and internet access requests are done, and the [verification checks](../prerequisites/networking.md#verify) pass.
- You can log in to [console.redhat.com](https://console.redhat.com/openshift) with a Red Hat account that has an OpenShift subscription or trial. The installer uses the pull secret tied to that account.
- You can reach each node's BMC to attach virtual media and power it on.
- Create an SSH key on the installation host so you can log in to the nodes as `core`:

    ```shell
    ssh-keygen -t ed25519 -N '' -f ~/.ssh/ocp-poc
    cat ~/.ssh/ocp-poc.pub
    ```

## 1. Cluster details

In the Hybrid Cloud Console, go to **OpenShift** > click **Create cluster with Assisted Installer** button.

| Field                                     | Value                                                     |
| :---                                      | :---                                                      |
| Disconnected environment toggle           | Off                                                       |
| Cluster name                              | Cluster name from the worksheet, such as `poc`            |
| Base domain                               | Base domain from the worksheet, such as `ocp.example.com` |
| OpenShift version                         | The latest OpenShift 5.0 release                          |
| CPU architecture                          | `x86_64`                                                  |
| Integrate with external partner platforms | No platform integration                                   |
| Number of control plane nodes             | 3 (highly available cluster)                              |
| Hosts' network configuration              | Static IP, bridges, and bonds                             |
| Encryption of installation disks          | Off                                                       |

Click **Next**.

## 2. Static network configurations

Enter the static network configuration for every node. In **Configure via**, select **Form view**.

### Network-wide configurations

| Field                 | Value                                                     |
| :---                  | :---                                                      |
| Networking stack type | IPv4                                                      |
| Use VLAN              | Selected only if the switch ports are trunks              |
| VLAN ID               | VLAN ID from the worksheet, such as `10`                  |
| DNS                   | DNS servers from the worksheet                            |
| Machine network       | Machine network from the worksheet, such as `10.1.0.0/24` |
| Default gateway       | Default gateway from the worksheet, such as `10.1.0.1`    |

Click **Next**.

### Host specific configurations

Fill in one host configuration per node, then click **Add another host configuration** for the next one. Take the MAC addresses from the worksheet; the installer matches each configuration to a node by MAC address.

#### No bond

| Field             | Value                                                             |
| :---              | :---                                                              |
| MAC address       | MAC address of the node's NIC, such as `aa:bb:cc:dd:ee:00`        |
| IP address (IPv4) | Node IP address from the worksheet, such as `10.1.0.11` for `cp0` |

#### Use bond

| Field              | Value                                                             |
| :---               | :---                                                              |
| Bond type          | `802.3ad` for LACP, or `active-backup` if the switch has no LACP  |
| Port 1 MAC address | MAC address of the first bond port                                |
| Port 2 MAC address | MAC address of the second bond port                               |
| IP address (IPv4)  | Node IP address from the worksheet, such as `10.1.0.11` for `cp0` |

Click **Next** after all six nodes are entered.

## 3. Operators

Leave Operators unselected. Install them after the cluster is up, as described in the [Configuration](../configuration/index.md) section.

Click **Next**.

## 4. Host discovery

Click **Add hosts** and set:

| Field                                       | Value                                                      |
| :---                                        | :---                                                       |
| Provisioning type                           | **Minimal image file: Provision with virtual media**       |
| SSH public key                              | Contents of `~/.ssh/ocp-poc.pub`                           |
| Configure cluster-wide proxy settings       | Only with a proxy: HTTP and HTTPS proxy URLs and `noProxy` |
| Configure cluster-wide trusted certificates | Only with a TLS-intercepting proxy: the CA bundle (PEM)    |

Click **Generate Discovery ISO**, then download the ISO or copy its URL. The minimal ISO is about 100 MB and downloads the rest of the image when it boots.

Boot every node from the ISO through its BMC: attach the ISO as virtual media, set a one-time boot from the virtual CD, and power on the node. Within a few minutes each node appears in the host list.

!!! warning "Serve the ISO from the same network as the nodes"

    Host the ISO on a machine on the same network as the nodes, such as the installation host, and attach it to each BMC from there. Do not attach it from your laptop through the BMC web console over a remote connection. The BMC streams the ISO over that connection while the node boots, and a slow or unstable link can cause the node to boot slowly, fail to load the image, or drop the virtual media partway through discovery.

When all six nodes are listed in the Host Inventory section:

- **Host names:** check each name matches the worksheet. Without a PTR record, nodes are named after their MAC address; rename them from the host's options menu.
- **Roles:** set each node to **Control plane node** or **Worker** instead of **Auto-assign**, so the roles match your plan.
- **Run workloads on control plane nodes:** leave it off. With six nodes, workloads run on the workers.
- **NTP sources:** with static IP addresses, nodes do not get NTP servers from DHCP. If a node shows an NTP synchronization failure, click its status, select **Add NTP sources**, and enter the NTP servers from the worksheet, such as `10.1.0.3`. They apply to every node.
- **Status:** wait until every node shows **Ready**. Click a status to see which validation failed.

## 5. Storage

Expand each node and check that the disk with the **Installation disk** role is the install disk from the worksheet; match it by serial number or WWN. The installer picks one at random if a node has several disks.

The installer formats every bootable disk, not only the installation disk. Clear **Format** on any disk that must keep its data.

## 6. Networking

| Field                   | Value                                                                    |
| :---                    | :---                                                                     |
| Network management      | **Cluster-managed networking**                                           |
| Network type            | Open Virtual Networking (OVN)                                            |
| Networking stack type   | IPv4                                                                     |
| Machine network         | Machine network from the worksheet, such as `10.1.0.0/24`                |
| API IP                  | API VIP, such as `10.1.0.5`                                              |
| Ingress IP              | Ingress VIP, such as `10.1.0.6`                                          |
| Use advanced networking | Only if the default pod or service network overlaps one of your networks |
| Host SSH public key     | Selected, to keep SSH access to the nodes after the install              |

Wait for the validations to finish, then click **Next**. Skip **Custom manifests** unless you have a specific need.

## 7. Install

On **Review and create**, check the summary against the worksheet and click **Install cluster**. Each node writes RHCOS to its installation disk and reboots. Follow progress per node from the **Status** column.

After the first reboot, each node must boot from its installation disk, not the ISO. A one-time virtual media boot handles this. If a node boots the ISO again, its status changes to **Installing, pending user action**: eject the virtual media, set the boot order to the installation disk, and restart it.

## 8. Access the cluster

When the install finishes, the console shows the web console URL, the `kubeadmin` password, and a download for the `kubeconfig` file. Save the password and download the `kubeconfig` right away; it is available for 20 days.

```shell
mkdir -p ~/poc/auth
mv ~/Downloads/kubeconfig ~/poc/auth/
export KUBECONFIG=~/poc/auth/kubeconfig

oc get nodes              # 3 control plane and 3 worker nodes, all Ready
oc get clusterversion     # Available is True
oc get clusteroperators   # every Operator Available, none Degraded
```

??? info "Check etcd disk performance"

    Test each control plane disk. The output reports whether the 99th percentile fsync is fast enough for etcd:

    ```shell
    oc debug node/cp0.poc.ocp.example.com -- chroot /host \
      podman run --rm --volume /var/lib/etcd:/var/lib/etcd:Z quay.io/cloud-bulldozer/etcd-perf
    ```

Open the web console URL, log in as `kubeadmin`, and bookmark it. Next, configure an [identity provider](../configuration/identity.md) so you can stop using `kubeadmin`.

## Troubleshooting

| Symptom                                                | Check                                                                                                                                 |
| :---                                                   | :---                                                                                                                                  |
| A node does not appear in the host list                | Log in with `ssh -i ~/.ssh/ocp-poc core@<node_ip>` and run `sudo journalctl -u agent.service`. Look for DNS, proxy, or network errors |
| A node is **Insufficient** or **Not ready**            | Click the status to see the failing validation, such as NTP, disk speed, or packet loss between nodes                                 |
| The minimal ISO fails to download its root file system | The node cannot reach the internet, or the static network configuration is wrong                                                      |
| A node boots the ISO after installing                  | Fix the boot order; see [Install](#7-install)                                                                                         |

## More information

- [Installing with the Assisted Installer web console](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/installing-with-ui) — every wizard step and option, including static networks, Operators, and custom manifests.
- [Booting hosts with the discovery image](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/assembly_booting-hosts-with-the-discovery-image) — booting from a USB drive, Redfish virtual media, or iPXE.
- [Preinstallation validations](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/assembly_preinstallation-validations) — what each host and cluster validation checks, and which ones block the install.
- [Network configuration](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/assembly_network-configuration) — cluster-managed networking, VIPs, and NMState examples for static networks.
- [Troubleshooting](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/assembly_troubleshooting) — discovery ISO problems, boot order, and partially successful installs.
