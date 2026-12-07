# Microsegmentation

Microsegmentation limits which workloads can talk to each other, so a compromised pod or virtual machine (VM) cannot reach everything else in the cluster. In OpenShift you do this with network policies, which OVN-Kubernetes enforces on every node. This workshop applies the same zero-trust pattern to a containerized application and to VMs, and tests each step so you can see the effect.

| Part                                                              | Workload                                             | Policy API           | Time       |
| :---                                                              | :---                                                 | :---                 | ---:       |
| [1. Containerized application](#part-1-containerized-application) | Three-tier app: frontend, API, database              | `NetworkPolicy`      | 20 minutes |
| [2. VM on the pod network](#part-2-vm-on-the-pod-network)         | A web server VM on the default pod network           | `NetworkPolicy`      | 15 minutes |
| [3. VM on a secondary network](#part-3-vm-on-a-secondary-network) | A web server VM on an OVN-Kubernetes layer 2 network | `MultiNetworkPolicy` | 20 minutes |

## Before you start

- You are logged in with `oc` as a user who can create projects. Part 3 also needs the `cluster-admin` role once, to enable multi-network policy.
- To live-migrate the VM in part 2, you need the `cluster-admin` role or the `kubevirt.io:migrate` cluster role. A cluster administrator can grant it after you create the project in part 2, with `oc create rolebinding kvmigrate --clusterrole=kubevirt.io:migrate --user=<user> -n microseg-vm`.
- For parts 2 and 3: `virtctl` is installed, for the live migration and console steps.
- For parts 2 and 3: OpenShift Virtualization is installed, and the `rhel9` boot source is available. See [OpenShift Virtualization](../configuration/virtualization.md). Check with:

    ```shell
    oc get datasource rhel9 -n openshift-virtualization-os-images   # exists
    ```

- Define this helper in your shell. It runs `curl` from inside a workload and prints the HTTP status code. Any code, such as `200` or `403`, means the connection was allowed; `000` means it was blocked.

    ```shell
    check() {  # check <project> <workload> <url>
      printf '%-38s %-40s ' "$2" "$3"
      oc exec -n "$1" "$2" -- curl -s -o /dev/null -w '%{http_code}\n' --max-time 3 "$3" 2>/dev/null || true
    }
    ```

## How network policies work

Read these rules once; every step in the workshop follows from them.

- **Default allow.** A pod or VM that no policy selects accepts traffic from anywhere in the cluster.
- **Selecting means isolating.** As soon as one policy selects a workload for ingress, it accepts only the traffic that a policy allows. The same applies to egress.
- **Allow rules only.** There are no deny rules. You deny by not allowing, and policies add up: a connection is allowed if any policy allows it.
- **Labels, not IP addresses.** Policies select workloads and peers by label (`podSelector`) and project (`namespaceSelector`), so they keep working when pods restart or scale.
- **VMs are pods too.** Each VM runs in a `virt-launcher` pod that gets the labels from the VM template, so the same policies apply to it.

The pattern for every part is the same: **deny everything, then allow only the flows the application needs.**

## Part 1: Containerized application

You deploy a three-tier shop. The goal: users reach the frontend through a route, the frontend calls the API, the API calls the database, and nothing else can talk to anything.

```mermaid
flowchart LR
    U[Users] -->|route| F[frontend]
    F -->|8080| A[api]
    A -->|8080| D[db]
    X[intruder<br>other project] -. blocked .-> A
    X -. blocked .-> D
    F -. blocked .-> D
```

### 1.1 Deploy the application

Each tier is an Apache web server on port 8080, labeled `app=shop` and `tier=<name>`. Using the same server for every tier keeps the workshop simple; only the labels and flows matter.

```shell
oc new-project microseg-app

for tier in frontend api db; do
oc apply -n microseg-app -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${tier}
  labels:
    app: shop
    tier: ${tier}
spec:
  replicas: 1
  selector:
    matchLabels:
      app: shop
      tier: ${tier}
  template:
    metadata:
      labels:
        app: shop
        tier: ${tier}
    spec:
      containers:
        - name: httpd
          image: registry.access.redhat.com/ubi10/httpd-24
          ports:
            - containerPort: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: ${tier}
spec:
  selector:
    app: shop
    tier: ${tier}
  ports:
    - port: 8080
EOF
done

oc expose service frontend -n microseg-app
oc get pods -n microseg-app    # three pods Running
```

Create an intruder in a second project. It plays the role of a compromised workload elsewhere in the cluster:

```shell
oc new-project microseg-other
oc create deployment intruder --image=registry.access.redhat.com/ubi10/ubi-minimal -n microseg-other -- sleep infinity
oc project microseg-app
```

### 1.2 Test before any policy

Run every flow. Without policies, everything is open, even from the other project:

```shell
FRONTEND=http://$(oc get route frontend -n microseg-app -o jsonpath='{.spec.host}')
curl -s -o /dev/null -w 'route -> frontend %{http_code}\n' ${FRONTEND}

check microseg-app   deploy/frontend http://api:8080
check microseg-app   deploy/frontend http://db:8080
check microseg-app   deploy/api      http://db:8080
check microseg-other deploy/intruder http://api.microseg-app.svc:8080
check microseg-other deploy/intruder http://db.microseg-app.svc:8080
```

Every line prints a status code. The intruder can reach the database, which is what microsegmentation prevents.

### 1.3 Deny all ingress

An empty `podSelector` selects every pod in the project. With no `ingress` rules, every pod now rejects all incoming traffic:

```shell
oc apply -n microseg-app -f - <<'EOF'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-ingress
spec:
  podSelector: {}
  policyTypes:
    - Ingress
EOF
```

Run the tests from step 1.2 again. Every `check` line prints `000`. The route returns `503`: the router answers, but it cannot reach the frontend, so users cannot either.

### 1.4 Allow the router to reach the frontend

Routes are served by the router pods in the `openshift-ingress` namespace. Allow traffic from that namespace to the frontend only. The `policy-group.network.openshift.io/ingress` label selects the router namespace, whether the router uses the pod network or the host network:

```shell
oc apply -n microseg-app -f - <<'EOF'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-router-to-frontend
spec:
  podSelector:
    matchLabels:
      tier: frontend
  policyTypes:
    - Ingress
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              policy-group.network.openshift.io/ingress: ""
      ports:
        - protocol: TCP
          port: 8080
EOF

curl -s -o /dev/null -w 'route -> frontend %{http_code}\n' ${FRONTEND}    # 403 again: the Apache test page, so the route works
```

### 1.5 Allow frontend to API and API to database

Each policy selects the receiving tier and names the only tier allowed to call it, on one port:

```shell
oc apply -n microseg-app -f - <<'EOF'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-frontend-to-api
spec:
  podSelector:
    matchLabels:
      tier: api
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              tier: frontend
      ports:
        - protocol: TCP
          port: 8080
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-api-to-db
spec:
  podSelector:
    matchLabels:
      tier: db
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              tier: api
      ports:
        - protocol: TCP
          port: 8080
EOF
```

A `podSelector` peer without a `namespaceSelector` matches pods in the policy's own project only. That is why the intruder, which has no `tier` label and lives in another project, stays blocked.

### 1.6 Test again

Run the tests from step 1.2 again and compare:

| Flow                 | Before policies | After policies |
| :---                 | :---            | :---           |
| Route to frontend    | Allowed         | Allowed        |
| Frontend to API      | Allowed         | Allowed        |
| Frontend to database | Allowed         | **Blocked**    |
| API to database      | Allowed         | Allowed        |
| Intruder to API      | Allowed         | **Blocked**    |
| Intruder to database | Allowed         | **Blocked**    |

In the web console, **Networking** > **NetworkPolicies** in the `microseg-app` project lists the four policies. Open one to see the pods it selects and the traffic it allows.

### 1.7 Optional: lock down egress

Ingress policies stop others from reaching a tier. Egress policies stop a compromised tier from reaching out, for example to download tools or scan the network. Deny all egress, then allow DNS and each tier's one outbound flow:

```shell
oc apply -n microseg-app -f - <<'EOF'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-egress
spec:
  podSelector: {}
  policyTypes:
    - Egress
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-dns
spec:
  podSelector: {}
  policyTypes:
    - Egress
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: openshift-dns
      ports:
        - protocol: UDP
          port: 5353
        - protocol: TCP
          port: 5353
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-frontend-egress-to-api
spec:
  podSelector:
    matchLabels:
      tier: frontend
  policyTypes:
    - Egress
  egress:
    - to:
        - podSelector:
            matchLabels:
              tier: api
      ports:
        - protocol: TCP
          port: 8080
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-api-egress-to-db
spec:
  podSelector:
    matchLabels:
      tier: api
  policyTypes:
    - Egress
  egress:
    - to:
        - podSelector:
            matchLabels:
              tier: db
      ports:
        - protocol: TCP
          port: 8080
EOF
```

The DNS service listens on port 53, but the DNS pods listen on 5353. Network policies see the pod port, so the rule allows 5353.

Test that the allowed flows still work and that the tiers can no longer reach the internet:

```shell
check microseg-app deploy/frontend http://api:8080              # allowed
check microseg-app deploy/api      http://db:8080               # allowed
check microseg-app deploy/frontend https://www.redhat.com       # 000, blocked
check microseg-app deploy/db       http://api:8080              # 000, blocked
```

## Part 2: VM on the pod network

A VM connected to the default pod network runs inside its `virt-launcher` pod and uses the pod's IP address. Network policies select that pod by the labels in the VM template, so you secure the VM exactly as you secured the containers.

### 2.1 Create the VM and test clients

The VM boots RHEL 9 and starts a small web server on port 8080 through cloud-init. Note the `app: web-vm` label under `spec.template.metadata`: the `virt-launcher` pod gets it, and the policies use it.

```shell
oc new-project microseg-vm

oc apply -n microseg-vm -f - <<'EOF'
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: web-vm
spec:
  runStrategy: Always
  dataVolumeTemplates:
    - metadata:
        name: web-vm-rootdisk
      spec:
        sourceRef:
          kind: DataSource
          name: rhel9
          namespace: openshift-virtualization-os-images
        storage:
          resources:
            requests:
              storage: 30Gi
  template:
    metadata:
      labels:
        app: web-vm
    spec:
      domain:
        cpu:
          cores: 1
        memory:
          guest: 2Gi
        devices:
          disks:
            - name: rootdisk
              disk:
                bus: virtio
            - name: cloudinit
              disk:
                bus: virtio
          interfaces:
            - name: default
              masquerade: {}
      networks:
        - name: default
          pod: {}
      volumes:
        - name: rootdisk
          dataVolume:
            name: web-vm-rootdisk
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              user: cloud-user
              password: redhat-poc
              chpasswd: { expire: false }
              runcmd:
                - mkdir -p /srv/www && hostname > /srv/www/index.html
                - firewall-cmd --add-port=8080/tcp || true
                - nohup python3 -m http.server 8080 --directory /srv/www >/dev/null 2>&1 &
EOF

oc create service clusterip web-vm --tcp=8080:8080 -n microseg-vm    # selects app=web-vm
```

Create two test clients: `client` with the `role=client` label, which you will allow, and `intruder` without it:

```shell
oc create deployment client   --image=registry.access.redhat.com/ubi10/ubi-minimal -n microseg-vm -- sleep infinity
oc create deployment intruder --image=registry.access.redhat.com/ubi10/ubi-minimal -n microseg-vm -- sleep infinity
oc patch deployment client -n microseg-vm --type=merge -p '{"spec":{"template":{"metadata":{"labels":{"role":"client"}}}}}'

oc wait vm/web-vm -n microseg-vm --for=condition=Ready --timeout=900s
oc get pods -n microseg-vm --show-labels    # the virt-launcher-web-vm pod has app=web-vm
```

The first boot imports the disk, so it can take several minutes. Give cloud-init another minute after the VM is ready.

### 2.2 Test before any policy

```shell
check microseg-vm deploy/client   http://web-vm:8080
check microseg-vm deploy/intruder http://web-vm:8080
```

Both print `200`: any pod can reach the VM.

### 2.3 Allow only the client

Deny all ingress to the VM, then allow port 8080 from pods labeled `role=client`. These policies select only the VM, so the test pods keep working normally:

```shell
oc apply -n microseg-vm -f - <<'EOF'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: web-vm-deny-ingress
spec:
  podSelector:
    matchLabels:
      app: web-vm
  policyTypes:
    - Ingress
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: web-vm-allow-client
spec:
  podSelector:
    matchLabels:
      app: web-vm
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              role: client
      ports:
        - protocol: TCP
          port: 8080
EOF
```

### 2.4 Test again

```shell
check microseg-vm deploy/client   http://web-vm:8080    # 200, allowed
check microseg-vm deploy/intruder http://web-vm:8080    # 000, blocked
```

The policy also blocks every other port, such as SSH on 22, from every pod, including `client`. To allow SSH from an admin pod, add a rule with a different label and port 22.

!!! info "The policy follows the VM during live migration"

    Live-migrate the VM and run the tests again. The new `virt-launcher` pod gets the same labels, so the same policies apply on the new node. Traffic on the pod network pauses briefly during the migration.

    ```shell
    virtctl migrate web-vm -n microseg-vm
    oc get vmi web-vm -n microseg-vm -w     # wait until it runs on another node
    ```

## Part 3: VM on a secondary network

Many VMs connect to a secondary network, so they keep an IP address on a real VLAN or a dedicated segment. `NetworkPolicy` does not apply to secondary interfaces; `MultiNetworkPolicy` does. It uses the same rule format, with two differences for VMs:

- An annotation names the network attachment definition (NAD) the policy applies to.
- Rules must use `ipBlock` peers. Pod and namespace selectors are not supported for VMs on secondary networks.

Multi-network policy works on OVN-Kubernetes secondary networks, such as a layer 2 overlay or a localnet, and on MACVLAN, IPVLAN, and SR-IOV. It does **not** work on Linux bridge networks, such as the `vlan100` network on the [OpenShift Virtualization](../configuration/virtualization.md) page. This part uses an OVN-Kubernetes layer 2 overlay, which needs no switch or node configuration.

```mermaid
flowchart LR
    C["l2-client<br>192.168.100.30"] -->|8080| V["app-vm<br>192.168.100.10"]
    I["l2-intruder<br>192.168.100.40"] -. blocked .-> V
```

### 3.1 Enable multi-network policy

A cluster administrator turns on multi-network policy once for the cluster. It does not restart nodes:

```shell
oc patch network.operator.openshift.io cluster --type=merge -p '{"spec":{"useMultiNetworkPolicy":true}}'
oc get network.operator.openshift.io cluster -o jsonpath='{.spec.useMultiNetworkPolicy}{"\n"}'    # true
```

### 3.2 Create the layer 2 network

The NAD creates a cluster-wide logical switch named `microseg-l2`. It has no `subnets` field, because OpenShift Virtualization does not support IP address management on it; each workload sets its own static address.

```shell
oc apply -n microseg-vm -f - <<'EOF'
apiVersion: k8s.cni.cncf.io/v1
kind: NetworkAttachmentDefinition
metadata:
  name: l2-net
spec:
  config: |-
    {
      "cniVersion": "0.3.1",
      "name": "microseg-l2",
      "type": "ovn-k8s-cni-overlay",
      "topology": "layer2",
      "netAttachDefName": "microseg-vm/l2-net"
    }
EOF
```

### 3.3 Create the VM and test clients

The VM keeps a pod network interface for cloud-init and internet access, and adds a second interface on `l2-net` with the static address `192.168.100.10`. The template label is `app: app-vm`.

```shell
oc apply -n microseg-vm -f - <<'EOF'
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: app-vm
spec:
  runStrategy: Always
  dataVolumeTemplates:
    - metadata:
        name: app-vm-rootdisk
      spec:
        sourceRef:
          kind: DataSource
          name: rhel9
          namespace: openshift-virtualization-os-images
        storage:
          resources:
            requests:
              storage: 30Gi
  template:
    metadata:
      labels:
        app: app-vm
    spec:
      domain:
        cpu:
          cores: 1
        memory:
          guest: 2Gi
        devices:
          disks:
            - name: rootdisk
              disk:
                bus: virtio
            - name: cloudinit
              disk:
                bus: virtio
          interfaces:
            - name: default
              masquerade: {}
            - name: l2
              bridge: {}
      networks:
        - name: default
          pod: {}
        - name: l2
          multus:
            networkName: l2-net
      volumes:
        - name: rootdisk
          dataVolume:
            name: app-vm-rootdisk
        - name: cloudinit
          cloudInitNoCloud:
            networkData: |
              version: 2
              ethernets:
                eth0:
                  dhcp4: true
                eth1:
                  addresses:
                    - 192.168.100.10/24
            userData: |
              #cloud-config
              user: cloud-user
              password: redhat-poc
              chpasswd: { expire: false }
              runcmd:
                - mkdir -p /srv/www && hostname > /srv/www/index.html
                - firewall-cmd --add-port=8080/tcp || true
                - nohup python3 -m http.server 8080 --directory /srv/www >/dev/null 2>&1 &
EOF
```

Create two client pods on the same layer 2 network, each with a static address. `l2-client` (`192.168.100.30`) will be allowed, and `l2-intruder` (`192.168.100.40`) will not:

```shell
for c in l2-client:192.168.100.30 l2-intruder:192.168.100.40; do
  oc run ${c%%:*} -n microseg-vm --image=registry.access.redhat.com/ubi10/ubi-minimal \
    --annotations="k8s.v1.cni.cncf.io/networks=[{\"name\":\"l2-net\",\"ips\":[\"${c##*:}/24\"]}]" \
    -- sleep infinity
done

oc wait vm/app-vm -n microseg-vm --for=condition=Ready --timeout=900s
```

### 3.4 Test before any policy

```shell
check microseg-vm pod/l2-client   http://192.168.100.10:8080    # 200
check microseg-vm pod/l2-intruder http://192.168.100.10:8080    # 200
```

### 3.5 Allow only the client address

The `policy-for` annotation ties each policy to `l2-net`. The first policy denies all ingress on that network to the VM. The second allows port 8080 from the client's address only:

```shell
oc apply -n microseg-vm -f - <<'EOF'
apiVersion: k8s.cni.cncf.io/v1beta1
kind: MultiNetworkPolicy
metadata:
  name: app-vm-deny-ingress
  annotations:
    k8s.v1.cni.cncf.io/policy-for: microseg-vm/l2-net
spec:
  podSelector:
    matchLabels:
      app: app-vm
  policyTypes:
    - Ingress
---
apiVersion: k8s.cni.cncf.io/v1beta1
kind: MultiNetworkPolicy
metadata:
  name: app-vm-allow-client
  annotations:
    k8s.v1.cni.cncf.io/policy-for: microseg-vm/l2-net
spec:
  podSelector:
    matchLabels:
      app: app-vm
  policyTypes:
    - Ingress
  ingress:
    - from:
        - ipBlock:
            cidr: 192.168.100.30/32
      ports:
        - protocol: TCP
          port: 8080
EOF

oc get multi-networkpolicy -n microseg-vm
```

On a real VLAN, use the client subnet instead of a single address, such as a jump host range or an application tier's subnet. Without `subnets` in the NAD, OVN-Kubernetes does not stop a workload from using another workload's IP address on this network, so treat `ipBlock` rules here as segmentation, not identity.

### 3.6 Test again

```shell
check microseg-vm pod/l2-client   http://192.168.100.10:8080    # 200, allowed
check microseg-vm pod/l2-intruder http://192.168.100.10:8080    # 000, blocked
```

The policies apply only to `l2-net`. The VM's pod network interface is still governed by `NetworkPolicy`, and it has none yet, so add policies like part 2 if you also use that interface.

## Clean up

```shell
oc delete project microseg-app microseg-other microseg-vm
```

Leave multi-network policy enabled if you plan to use it. To turn it off, set `useMultiNetworkPolicy` to `false` with the command from step 3.1.

## Troubleshooting

| Symptom                                         | Check                                                                                                                                                                   |
| :---                                            | :---                                                                                                                                                                    |
| `check` prints nothing or an error              | The workload is not running. Run `oc get pods -n <project>`                                                                                                             |
| An allowed flow prints `000`                    | Run `oc describe networkpolicy -n <project>` and compare the selectors with `oc get pods --show-labels`. A typo in a label silently blocks the flow                     |
| The route fails after step 1.4                  | The policy must allow the frontend's container port, 8080, not the route or service port                                                                                |
| Names do not resolve after step 1.7             | The DNS rule must allow port 5353, not only 53                                                                                                                          |
| The VM test prints `000` before any policy      | cloud-init has not finished, or the VM was restarted: the web server starts only on the first boot. Log in with `virtctl console web-vm -n microseg-vm` as `cloud-user` |
| The VM does not start                           | Run `oc get dv -n microseg-vm` and `oc describe vm <name> -n microseg-vm`. Check that the `rhel9` boot source and a default storage class exist                         |
| A multi-network policy has no effect            | Check that `useMultiNetworkPolicy` is `true`, the `policy-for` annotation is `<project>/<nad>`, and the rules use `ipBlock`                                             |
| The client pods do not get the `l2-net` address | Run `oc describe pod l2-client -n microseg-vm` and check the `k8s.v1.cni.cncf.io/network-status` annotation                                                             |

## More information

- [Network policy](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/network_security/network-policy) — creating, viewing, and editing network policies, default policies for new projects, and multitenant isolation.
- [Admin network policy](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/network_security/admin-network-policy) — AdminNetworkPolicy and BaselineAdminNetworkPolicy: cluster-wide rules that apply before and after project network policies.
- [Secondary networks](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/multiple_networks/secondary-networks) — OVN-Kubernetes layer 2 and localnet networks, and configuring multi-network policy.
- [Connecting a VM to an OVN-Kubernetes layer 2 secondary network](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/networking#virt-connecting-vm-to-ovn-secondary-network) — the layer 2 NAD for VMs, IP addressing, and multi-network policy limits for VMs.
- [Zero trust networking](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/network_security/zero-trust-networking) — how network policy fits with other OpenShift security controls.
