# Node failure simulation

Power off a worker without warning and watch the workloads on it recover. One failure tests three kinds of workload at once:

| Workload                       | What it shows                                                                                     |
| :---                           | :---                                                                                              |
| Deployment with three replicas | The application keeps serving from the other replicas, and a replacement pod starts elsewhere     |
| StatefulSet with an RWO volume | The pod and its ReadWriteOnce (RWO) volume move to another node only after the node is remediated |
| Virtual machine (VM)           | The VM restarts on a healthy worker with its ReadWriteMany (RWX) disk                             |

Workload Availability detects the failed node, and Self Node Remediation makes sure it is down, then releases its pods and volumes so they can start elsewhere. The test takes about 30 minutes, plus the time for the node to come back.

A node failure is not a live migration. The VM's guest OS stops when the node dies, so the VM boots again on the new node: running processes and memory are lost, but the data on its disks is kept. Live migration applies only to planned work, such as drains and updates.

!!! warning "This test powers off a worker"

    Run it only on the POC cluster, and only when all nodes are `Ready`. With OpenShift Data Foundation on the workers, storage runs degraded until the node is back.

## Before you start

- You are logged in with `oc` as a user with the `cluster-admin` role.
- Workload Availability is configured with a node health check for the workers, as on the [Workload availability](../configuration/workload-availability.md) page.
- A default storage class exists, as on the [Storage](../configuration/storage.md) page.
- For the VM: OpenShift Virtualization is configured, as on the [OpenShift Virtualization](../configuration/virtualization.md) page, with a default storage class for virtualization that supports RWX, and the `rhel9` boot source is available. `virtctl` is installed, and you have the SSH key pair `~/.ssh/ocp-poc` from the installation. Skip the VM steps if you do not use OpenShift Virtualization.
- The other two workers have room for the workloads of the failed worker.
- For a power-off from the BMC, and to power the node back on, you have access to the worker BMCs.

## 1. Deploy the container workloads

The Deployment runs three replicas of the Red Hat Universal Base Image (UBI) Apache image, one on each worker, behind a route. The StatefulSet runs three pods, each with its own RWO volume:

```shell
oc new-project poc-failover

oc apply -n poc-failover -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: failover-web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: failover-web
  template:
    metadata:
      labels:
        app: failover-web
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: failover-web
      containers:
        - name: httpd
          image: registry.access.redhat.com/ubi10/httpd-24
          ports:
            - containerPort: 8080
          readinessProbe:
            tcpSocket:
              port: 8080
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              memory: 256Mi
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: failover-data
spec:
  replicas: 3
  serviceName: failover-data
  selector:
    matchLabels:
      app: failover-data
  template:
    metadata:
      labels:
        app: failover-data
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: failover-data
      containers:
        - name: app
          image: registry.access.redhat.com/ubi10/ubi-minimal
          command: ["sleep", "infinity"]
          resources:
            requests:
              cpu: 10m
              memory: 32Mi
          volumeMounts:
            - name: data
              mountPath: /data
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ["ReadWriteOnce"]
        resources:
          requests:
            storage: 1Gi
EOF

oc expose deployment failover-web --port=8080 -n poc-failover
oc expose service failover-web -n poc-failover
oc rollout status deployment/failover-web -n poc-failover
oc rollout status statefulset/failover-data -n poc-failover
oc get pods -n poc-failover -o wide    # the replicas run on different workers
```

## 2. Create the VM

`runStrategy: Always` tells OpenShift Virtualization to start the VM again after it stops for any reason, including node loss. Without it, the VM stays stopped after the failure:

```shell
SSH_KEY=$(cat ~/.ssh/ocp-poc.pub)

oc apply -n poc-failover -f - <<EOF
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: failover-vm
spec:
  runStrategy: Always
  instancetype:
    name: u1.small
  preference:
    name: rhel.9
  dataVolumeTemplates:
    - metadata:
        name: failover-vm-rootdisk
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
    spec:
      domain:
        devices: {}
      volumes:
        - name: rootdisk
          dataVolume:
            name: failover-vm-rootdisk
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              user: cloud-user
              ssh_authorized_keys:
                - ${SSH_KEY}
EOF

oc wait vm/failover-vm -n poc-failover --for=condition=Ready --timeout=900s
oc get pvc failover-vm-rootdisk -n poc-failover    # ACCESS MODES RWX
```

The VM disk must be RWX. With an RWO disk, the VM cannot attach the disk on another node until the failed node's volume attachment is released, which can take several minutes longer.

## 3. Record the state before the failure

Fail the node the VM runs on, so one failure hits all three workloads. Without a VM, set `NODE` to any worker instead. Write a marker file in the VM and in the StatefulSet pod on that node, and note the VM's boot time:

```shell
NODE=$(oc get vmi failover-vm -n poc-failover -o jsonpath='{.status.nodeName}')
echo "Failing ${NODE}"
oc get pods -n poc-failover -o wide --field-selector spec.nodeName=${NODE}

virtctl ssh -n poc-failover cloud-user@vm/failover-vm -i ~/.ssh/ocp-poc \
  --command 'echo "written before the failure" | sudo tee /var/tmp/marker; uptime -s'

DATA_POD=$(oc get pods -n poc-failover -l app=failover-data --field-selector spec.nodeName=${NODE} -o name | head -1)
oc exec -n poc-failover ${DATA_POD} -- sh -c 'echo "written before the failure" > /data/marker'
echo ${DATA_POD}
```

Open three more terminals. In the first, poll the route once a second. Any HTTP code, such as `403` from the Apache test page, means a replica answered; `000` means the request failed:

```shell
WEB=http://$(oc get route failover-web -n poc-failover -o jsonpath='{.spec.host}')
while true; do echo "$(date +%T) $(curl -s -o /dev/null -w '%{http_code}' --max-time 2 ${WEB})"; sleep 1; done
```

In the second, watch the nodes. In the third, watch the pods; the VM runs in the `virt-launcher` pod:

```shell
oc get nodes -w
```

```shell
oc get pods -n poc-failover -o wide -w
```

## 4. Fail the node

Stop the node without a clean shutdown, as in a power or hardware failure. Note the time first:

=== "Power off from the BMC"

    The most realistic test. Run `date +%T`, then in the BMC web interface of the node, select a hard power off, such as **Power Off** or **Force Off**, not a graceful shutdown.

=== "Kernel power off"

    If you have no BMC access, the kernel can power off the node immediately, without stopping services or unmounting disks. The command hangs when the node goes down; press `Ctrl+C`:

    ```shell
    date +%T
    oc debug node/${NODE} -- chroot /host sh -c 'echo o > /proc/sysrq-trigger'
    ```

Do not use `systemctl reboot` or `shutdown`. A clean reboot stops pods gracefully, and the node usually returns before the unhealthy duration expires, so it does not test failover.

## 5. Watch the recovery

With the node health check durations from the [Workload availability](../configuration/workload-availability.md#3-create-the-node-health-check) page, expect this sequence:

| Time after the failure | What happens                                                                                                               | Where you see it                   |
| :---                   | :---                                                                                                                       | :---                               |
| Under 1 minute         | The node stops reporting, and its `Ready` condition becomes `Unknown`. Its pods are marked not ready and leave the service | `oc get nodes` shows `NotReady`    |
| About 1 minute later   | The unhealthy duration expires, and the node health check creates a remediation for the node                               | `oc get snr -A`                    |
| Seconds to minutes     | Self Node Remediation waits until the node is safely down, then deletes its pods and releases its volumes                  | The old pods disappear             |
| About 1 minute later   | The Deployment, the StatefulSet, and the VM start their replacements on the healthy workers and attach the volumes         | New pods, and the VM on a new node |

- **Deployment:** the route keeps answering from the other two replicas. Until the node is marked not ready, a request can still reach the failed replica, so expect at most a few `000` lines at the start. After the node is remediated, a replacement replica starts on a healthy worker.
- **StatefulSet:** the pod on the failed node is not replaced until the node is remediated. A StatefulSet never runs two pods with the same name, and an RWO volume can attach to only one node, so this is the workload that depends most on remediation. Without it, the pod waits until the node comes back.
- **VM:** the VM is down from the failure until it boots on the new node.

Self Node Remediation cannot reach a powered-off node, so it waits until it can safely assume the node has rebooted, at least `safeTimeToAssumeNodeRebootedSeconds`, before it frees the workloads. Expect the workloads to run again a few minutes after the failure.

When the VM shows `Running` on another node, note the time with `date +%T`.

## 6. Verify

Check the remediation, the StatefulSet pod, and the VM. Both marker files are still there; the VM's boot time is new, because it restarted:

```shell
oc get snr -A
oc get pods,vmi -n poc-failover -o wide           # nothing runs on ${NODE}
oc get events -n poc-failover --sort-by=.lastTimestamp | tail

oc exec -n poc-failover ${DATA_POD} -- cat /data/marker
virtctl ssh -n poc-failover cloud-user@vm/failover-vm -i ~/.ssh/ocp-poc \
  --command 'cat /var/tmp/marker; uptime -s'
```

Pods and the VM get new pod network IP addresses when they start on a new node. Clients should reach them through a service or route, not a pod IP address.

## 7. Bring the node back

A powered-off node stays off: power it on from its BMC. After a kernel power off, the node also stays off until you power it on.

When the node is `Ready` again, the node health check removes the remediation. New pods can be scheduled on it, but running pods do not move back. With OpenShift Data Foundation, wait for storage to recover before you run another test:

```shell
oc get nodes                                       # all Ready
oc get snr -A                                      # no remediations left
oc get cephcluster -n openshift-storage            # HEALTH_OK, after a few minutes
```

## Clean up

```shell
oc delete project poc-failover    # deletes the workloads, the VM, and their volumes
```

## Troubleshooting

| Symptom                                                 | Check                                                                                                                                                                                                    |
| :---                                                    | :---                                                                                                                                                                                                     |
| The node is `NotReady` but no remediation starts        | Run `oc describe nodehealthcheck nhc-worker`. Fewer healthy workers than `minHealthy`, or an update in progress, blocks remediation                                                                      |
| The remediation exists but nothing moves                | Self Node Remediation is still waiting for its safe time. Read the Self Node Remediation logs with `oc logs -n openshift-workload-availability <pod>`                                                    |
| The route returns `000` for more than a few seconds     | Fewer than two replicas were ready before the failure. Check `oc get deployment failover-web -n poc-failover` before you start                                                                           |
| The StatefulSet pod stays `ContainerCreating`           | Its RWO volume is still attached to the failed node. Run `oc describe pod <pod> -n poc-failover` and `oc get volumeattachment`                                                                           |
| The VM moves but takes many minutes                     | The VM disk is RWO. Check `oc get pvc -n poc-failover`, and use the RWX virtualization storage class                                                                                                     |
| The VM stays `Stopped` after the failure                | The VM does not have `runStrategy: Always`. Run `oc get vm failover-vm -n poc-failover -o jsonpath='{.spec.runStrategy}'`                                                                                |
| A replacement StatefulSet pod or the VM stays `Pending` | The other workers lack CPU or memory. Run `oc describe pod <pod> -n poc-failover`                                                                                                                        |
| Self Node Remediation is slow                           | The Operator waits at least its calculated minimum time. Find `calculated minimum time in seconds` in the `self-node-remediation-controller-manager` logs, and check the `self-node-remediation-ds` pods |

## More information

- [Virtual machine recovery from node failures](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/postinstallation-configuration#virt-vm-recovery-from-node-failures) — run strategies, health check durations, Self Node Remediation with hyperconverged storage, and failover capacity.
- [Node Health Check Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/discover-rhwa_node_health_check_operator_about) — how unhealthy nodes are detected and remediations are created.
- [Configure the Self Node Remediation Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/configure-rhwa_self_node_remediation_operator_configure) — remediation strategies, watchdog devices, and timing settings.
- [Troubleshoot operator setup and node remediation issues](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/troubleshoot-rhwa_troubleshoot_issues) — fixes for each Operator and how to gather data for support.
