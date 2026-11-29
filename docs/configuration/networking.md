# Networking

After the install, configure extra node networks, such as a second bond with VLANs for storage, virtual machine traffic, and live migration, with the Kubernetes NMState Operator. You describe the network you want in a `NodeNetworkConfigurationPolicy` (NNCP), and the Operator applies it to the matching nodes. If a change breaks a node's connectivity, the Operator rolls it back.

## Before you start

- You are logged in with `oc` as a user with the `cluster-admin` role.
- The switch ports for the extra NICs are configured: port channel for `802.3ad`, trunked VLANs, and MTU. See [Multiple bonds and VLANs](../prerequisites/networking.md#decisions) on the Networking prerequisites page.
- You have the NIC names, VLAN IDs, storage IP addresses, and MTU from the [prerequisites worksheet](../prerequisites/prerequisites.docx).

!!! warning "Leave the machine network interface alone"

    Do not change the interface that carries the machine network, such as `eno1` or `bond0`. OVN-Kubernetes attaches it to the `br-ex` bridge, and changing it with an NNCP can disconnect the node from the cluster. Configure only the extra NICs.

## 1. Install the NMState Operator

In the web console:

1. Go to **Ecosystem** > **Software Catalog**.
2. Search for `nmstate` and click **Kubernetes NMState Operator**.
3. Click **Install**, keep the default settings, and click **Install** again.
4. When the install finishes, click **View Operator**.

## 2. Create the NMState instance

The `NMState` instance starts the handler on every node that applies the policies.

1. On the Operator page, under **Provided APIs**, click **Create Instance** for **NMState**.
2. Keep the name `nmstate`. The instance is cluster-wide and must use this name.
3. Keep the default settings and click **Create**.

Confirm that the instance is ready and its pods are running:

```shell
oc wait --for=condition=Available nmstate/nmstate --timeout=600s
oc get pods -n openshift-nmstate   # all pods Running
```

## 3. Create the node network policy

Pick the example that matches your plan from the [Networking prerequisites](../prerequisites/networking.md#decisions) page, save it as `nncp-worker0.yaml`, and change the values to match the worksheet.

- **One policy per node when it sets IP addresses.** Each example that assigns an IP address targets one node with `kubernetes.io/hostname`. Create a copy for each worker, changing the policy name, the node name, and the IP address. Get node names with `oc get nodes`.
- **Keep related interfaces in one policy.** Put a bond and its VLANs, or a VLAN and its bridge, in the same policy. The Operator does not control the order in which separate policies are applied after a reboot, so splitting them can leave a node with a broken network.

=== "Single NIC"

    A static IP address on one extra NIC.

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: worker0-eno3
    spec:
      nodeSelector:
        kubernetes.io/hostname: worker0.poc.ocp.example.com
      desiredState:
        interfaces:
          - name: eno3
            type: ethernet
            state: up
            mtu: 1500
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.2.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
    ```

=== "Single NIC with VLAN"

    A VLAN on one extra NIC, with the IP address on the VLAN interface. The switch port must be a trunk that carries the VLAN.

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: worker0-eno3-vlan200
    spec:
      nodeSelector:
        kubernetes.io/hostname: worker0.poc.ocp.example.com
      desiredState:
        interfaces:
          - name: eno3
            type: ethernet
            state: up
            mtu: 1500
            ipv4:
              enabled: false
            ipv6:
              enabled: false
          - name: eno3.200
            type: vlan
            state: up
            mtu: 1500
            vlan:
              base-iface: eno3
              id: 200
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.2.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
    ```

=== "Bond"

    Two NICs in an LACP bond with a static IP address. The switch ports must be in a port channel.

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: worker0-bond1
    spec:
      nodeSelector:
        kubernetes.io/hostname: worker0.poc.ocp.example.com
      desiredState:
        interfaces:
          - name: bond1
            type: bond
            state: up
            mtu: 1500
            link-aggregation:
              mode: 802.3ad
              options:
                miimon: "100"
              port:
                - eno3
                - eno4
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.2.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
    ```

=== "Bond with VLAN"

    A VLAN on an LACP bond, with the IP address on the VLAN interface. The switch ports must be in a port channel that trunks the VLAN.

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: worker0-bond1-vlan200
    spec:
      nodeSelector:
        kubernetes.io/hostname: worker0.poc.ocp.example.com
      desiredState:
        interfaces:
          - name: bond1
            type: bond
            state: up
            mtu: 1500
            link-aggregation:
              mode: 802.3ad
              options:
                miimon: "100"
              port:
                - eno3
                - eno4
            ipv4:
              enabled: false
            ipv6:
              enabled: false
          - name: bond1.200
            type: vlan
            state: up
            mtu: 1500
            vlan:
              base-iface: bond1
              id: 200
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.2.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
    ```

=== "Storage"

    Two NICs dedicated to iSCSI or NVMe/TCP, each on its own storage subnet with jumbo frames. Storage multipathing, not a bond, provides the redundancy. No default route: the array's target portals are on these subnets.

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: worker0-storage
    spec:
      nodeSelector:
        kubernetes.io/hostname: worker0.poc.ocp.example.com
      desiredState:
        interfaces:
          - name: eno3
            description: Storage path A
            type: ethernet
            state: up
            mtu: 9000
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.2.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
          - name: eno4
            description: Storage path B
            type: ethernet
            state: up
            mtu: 9000
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.3.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
    ```

=== "Linux bridge"

    A bridge with no IP address, for attaching virtual machines to a physical network with OpenShift Virtualization. It has no per-node values, so one policy covers all workers.

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: workers-br1
    spec:
      nodeSelector:
        node-role.kubernetes.io/worker: ""
      desiredState:
        interfaces:
          - name: br1
            description: Bridge for virtual machine traffic
            type: linux-bridge
            state: up
            ipv4:
              enabled: false
            ipv6:
              enabled: false
            bridge:
              options:
                stp:
                  enabled: false
              port:
                - name: eno3
    ```

=== "Data plane bond"

    The full plan from the Networking prerequisites page: one bond for all data traffic, with a VLAN each for virtual machines, storage, and live migration, and a bridge on the virtual machine VLAN for OpenShift Virtualization.

    | Interface   | Purpose                                    | MTU  | IP address                           |
    | :---        | :---                                       | ---: | :---                                 |
    | `bond1`     | Data plane bond on `eno3` and `eno4`       | 9000 | None                                 |
    | `bond1.100` | Virtual machine traffic                    | 9000 | None                                 |
    | `bond1.200` | Storage                                    | 9000 | One per node, such as `10.2.0.21/24` |
    | `bond1.300` | Live migration                             | 9000 | None                                 |
    | `br1`       | Bridge on `bond1.100` for virtual machines | 9000 | None                                 |

    ```yaml
    apiVersion: nmstate.io/v1
    kind: NodeNetworkConfigurationPolicy
    metadata:
      name: worker0-bond1
    spec:
      nodeSelector:
        kubernetes.io/hostname: worker0.poc.ocp.example.com
      desiredState:
        interfaces:
          - name: bond1
            description: Data plane bond
            type: bond
            state: up
            mtu: 9000
            ipv4:
              enabled: false
            ipv6:
              enabled: false
            link-aggregation:
              mode: 802.3ad
              options:
                miimon: "100"
              port:
                - eno3
                - eno4
          - name: bond1.100
            description: Virtual machine traffic
            type: vlan
            state: up
            mtu: 9000
            vlan:
              base-iface: bond1
              id: 100
            ipv4:
              enabled: false
            ipv6:
              enabled: false
          - name: bond1.200
            description: Storage
            type: vlan
            state: up
            mtu: 9000
            vlan:
              base-iface: bond1
              id: 200
            ipv4:
              enabled: true
              dhcp: false
              address:
                - ip: 10.2.0.21
                  prefix-length: 24
            ipv6:
              enabled: false
          - name: bond1.300
            description: Live migration
            type: vlan
            state: up
            mtu: 9000
            vlan:
              base-iface: bond1
              id: 300
            ipv4:
              enabled: false
            ipv6:
              enabled: false
          - name: br1
            description: Bridge for virtual machine traffic on VLAN 100
            type: linux-bridge
            state: up
            mtu: 9000
            ipv4:
              enabled: false
            ipv6:
              enabled: false
            bridge:
              options:
                stp:
                  enabled: false
              port:
                - name: bond1.100
    ```

Apply the policy, then repeat for `worker1` and `worker2` if it sets IP addresses:

```shell
oc apply -f nncp-worker0.yaml
```

| Field                   | Value                                                                                                                  |
| :---                    | :---                                                                                                                   |
| `metadata.name`         | A name that sorts in the order you want policies applied, such as `worker0-bond1`                                      |
| `spec.nodeSelector`     | `kubernetes.io/hostname` with a node name from `oc get nodes`, or `node-role.kubernetes.io/worker: ""` for all workers |
| `link-aggregation.mode` | `802.3ad` with an LACP port channel, or `active-backup` without one. `balance-xor` is the only other supported mode    |
| `link-aggregation.port` | The NIC names from the worksheet                                                                                       |
| `mtu`                   | `1500`, or `9000` for jumbo frames end to end. A VLAN's MTU must not exceed its parent's                               |
| VLAN interface `name`   | `<parent>.<vlan_id>`, such as `bond1.200`. Bare metal supports only this format                                        |

## 4. Verify

```shell
oc get nncp    # each policy shows Available
oc get nnce    # one enactment per node and policy, all Available
```

Check the interfaces on a node, and test jumbo frames to the storage array without fragmentation:

```shell
oc debug node/worker0.poc.ocp.example.com -- chroot /host ip -br addr show
oc debug node/worker0.poc.ocp.example.com -- chroot /host ping -c 3 -M do -s 8972 <storage_array_ip>
```

A `-s 8972` ping fills a 9000-byte frame. If it fails while a normal ping works, the MTU is not 9000 somewhere along the path.

## Remove an interface

Deleting a policy does not remove its interfaces from the nodes. Set the interface's `state` to `absent` in the policy, apply it, then delete the policy:

```shell
# In nncp-worker0.yaml, change "state: up" to "state: absent" for each interface to remove
oc apply -f nncp-worker0.yaml
oc get nncp worker0-bond1        # wait for Available
oc delete nncp worker0-bond1
```

## Troubleshooting

| Symptom                                | Check                                                                                                                    |
| :---                                   | :---                                                                                                                     |
| A policy shows `Degraded` or `Failing` | Run `oc get nnce <node>.<policy> -o yaml` and read the error. The Operator has rolled the node back                      |
| A policy stays `Progressing`           | The Operator applies a policy to half the nodes at a time. Check which enactments are still pending with `oc get nnce`   |
| The bond comes up with only one port   | The switch port channel is not configured for LACP, or the NIC names are wrong. Compare with `oc get nns <node> -o yaml` |
| Normal pings work but large pings fail | An MTU on the NIC, bond, VLAN, switch, or array is lower than 9000                                                       |
| The policy is rejected                 | The interface name is reserved, such as `br0`, `br-int`, or anything starting with `ovn-k8s-` or `k8s-`                  |

## More information

- [Kubernetes NMState Operator](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/networking_operators/k8s-nmstate-about-the-k8s-nmstate-operator) — installing, monitoring, and uninstalling the Operator.
- [Observing and updating the node network state and configuration](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/kubernetes_nmstate/k8s-nmstate-updating-node-network-config) — policy rules, reserved interface names, and examples for bonds, VLANs, bridges, and static IP addresses.
- [Troubleshooting node network configuration](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/kubernetes_nmstate/k8s-nmstate-troubleshooting-node-network) — reading enactments and fixing failed policies.
- [NMState examples](https://nmstate.io/examples.html) — NMState syntax for every interface type.
