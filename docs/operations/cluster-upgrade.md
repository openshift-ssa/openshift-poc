# Cluster update

OpenShift updates itself in place: the Cluster Version Operator updates every cluster Operator, then the Machine Config Operator drains, updates, and reboots the nodes one at a time. Running an update during the POC shows that the cluster can be maintained while applications and VMs keep running. This page covers a patch update within {{ ocp_version }}.x and a minor update, such as 5.0 to 5.1, when one is available.

Plan for about 2 hours. The Operators take about an hour, then each node drains and reboots; bare metal servers can take 15 minutes or more to reboot. The control plane and worker nodes update at the same time, one node of each at a time.

## Before you start

- You are logged in with `oc` as a user with the `cluster-admin` role, using a token, such as `oc login -u kubeadmin`. The `oc adm upgrade recommend` command needs a token to check firing alerts; with the certificate in the installer's `kubeconfig`, it skips those checks.
- Your `oc` matches the target version or is newer. Download it from **?** > **Command Line Tools** in the web console after the update, or from the [OpenShift downloads](https://console.redhat.com/openshift/downloads) page before.
- Run a workload you can watch during the update, such as the two-replica application from [Deploy a web server](../workloads/web-server.md) or a VM with a ReadWriteMany disk.
- For a disconnected cluster, the target release is mirrored to your mirror registry.

!!! warning "There is no rollback"

    OpenShift does not support going back to an earlier version. An etcd backup is for disaster recovery, not for undoing an update. If an update fails, collect a must-gather and open a support case.

## 1. Check the cluster health

Do not update a cluster that is already unhealthy; problems get harder to diagnose during an update.

```shell
oc get clusterversion                    # AVAILABLE True, PROGRESSING False
oc get co | grep -v 'True *False *False'  # only the header line: every Operator Available, not Progressing, not Degraded
oc get nodes                             # all Ready, none SchedulingDisabled
oc get mcp                               # UPDATED True, DEGRADED False, and not paused
```

In the web console, check **Observe** > **Alerting** and resolve every **Critical** alert first.

## 2. Back up etcd

Take the backup at least 24 hours after the install: a backup taken before the first certificate rotation contains expired certificates. Take it on one control plane node, then copy it off the node:

```shell
oc debug --as-root node/cp0 -- chroot /host bash -c \
  '/usr/local/bin/cluster-backup.sh /home/core/assets/backup && chown -R core:core /home/core/assets/backup'
scp -i ~/.ssh/ocp-poc -r core@cp0.poc.ocp.example.com:/home/core/assets/backup ~/poc/etcd-backup-$(date +%F)
```

The backup has a snapshot `.db` file and a static pod resources `.tar.gz` file. Keep both. If the cluster uses a proxy, add `export HTTP_PROXY=<proxy_url> HTTPS_PROXY=<proxy_url> NO_PROXY=<no_proxy_list>;` at the start of the `bash -c` string.

## 3. Prepare Operators and workloads

| Check                  | Command or location                                  | What to do                                                                                                                               |
| :---                   | :---                                                 | :---                                                                                                                                     |
| Installed Operators    | **Ecosystem** > **Installed Operators**              | Approve any pending Operator updates. For a minor update, update every Operator to a version that supports the target release            |
| Machine health checks  | `oc get machinehealthcheck -n openshift-machine-api` | Pause every one listed. On bare metal clusters the list is usually empty                                                                 |
| Node health checks     | `oc get nodehealthcheck`                             | Nothing to do. Node Health Check stops remediating worker nodes while the cluster updates                                                |
| Pod disruption budgets | `oc get pdb -A`                                      | A budget with `ALLOWED DISRUPTIONS` of `0` blocks the node drain. Scale up the application, or relax the budget for the update           |
| VMs                    | `oc get vmi -A`                                      | VMs live-migrate off each node. A VM that cannot live-migrate, such as one with a ReadWriteOnce disk, blocks the drain until you stop it |

To pause a machine health check:

```shell
oc -n openshift-machine-api annotate mhc <mhc_name> cluster.x-k8s.io/paused=""
```

## 4. Choose the target version

`oc adm upgrade recommend` checks the cluster for update risks, such as critical alerts and blocked pod disruption budgets, and lists the recommended versions in your channel with any known issues:

```shell
oc adm upgrade recommend
```

New clusters use the `stable-{{ ocp_version }}` channel, which receives patch releases after Red Hat has seen them run on other clusters. Choose only versions listed as recommended.

!!! info "Minor update, such as 5.0 to 5.1"

    Updating to the latest patch release in your current channel first is recommended. Then switch to the channel for the next minor version and check the recommendations again:

    ```shell
    oc adm upgrade channel stable-5.1
    oc adm upgrade recommend
    ```

    A minor update needs every cluster Operator to report `Upgradeable` `True`. Check with `oc get clusterversion -o jsonpath='{.items[0].status.conditions[?(@.type=="Upgradeable")]}'`.

## 5. Start the update

=== "Web console"

    1. Go to **Administration** > **Cluster Settings**.
    2. On the **Details** tab, check that the channel is correct and the **Update status** shows **Updates available**.
    3. Select the target version and click **Save**.

    The page shows progress bars for the cluster Operators and for each node pool.

=== "CLI"

    ```shell
    oc adm upgrade --to=<version>     # a version from oc adm upgrade recommend
    ```

    Do not use `--force`; it skips release verification and the safety checks.

## 6. Watch the update

`oc adm upgrade status` shows the Operator progress, each node's phase, and any health issues in one view:

```shell
watch -n 30 oc adm upgrade status
```

The update runs in two phases:

| Phase             | What happens                                                                         | What you see                                                                          |
| :---              | :---                                                                                 | :---                                                                                  |
| Cluster Operators | The Cluster Version Operator updates each Operator in order. The API stays available | `Completion` rises in the control plane section                                       |
| Nodes             | Each node is cordoned, drained, updated, rebooted, and uncordoned                    | Nodes go `Ready,SchedulingDisabled`, then `NotReady,SchedulingDisabled`, then `Ready` |

While the nodes update, check that the workload keeps serving. In one terminal, poll the web server's route:

```shell
WEB=https://$(oc get route web -n poc-web -o jsonpath='{.spec.host}')
while true; do curl -sk -o /dev/null -w "$(date +%T) %{http_code}\n" --max-time 3 ${WEB}; sleep 5; done
```

In a second terminal, watch the VMs move between nodes:

```shell
oc get vmi -A -o wide -w
```

A single replica application is unavailable while its pod restarts on another node. To show zero downtime, run at least two replicas spread across workers.

## 7. Verify the update

```shell
oc get clusterversion        # VERSION is the target, PROGRESSING False
oc get co                    # every Operator on the new version, Available, not Degraded
oc get nodes -o wide         # all Ready, with the new kubelet version
oc get mcp                   # UPDATED True for master and worker
```

Then finish up:

- Resume any machine health checks you paused: `oc -n openshift-machine-api annotate mhc <mhc_name> cluster.x-k8s.io/paused-`.
- Check **Ecosystem** > **Installed Operators** for Operator updates the new release made available.
- Check **Observe** > **Alerting** for new firing alerts.
- Check **Administration** > **Cluster Settings** for further updates. A cluster that is several versions behind may need more than one update to reach the latest release.

## Troubleshooting

| Symptom                                           | Check                                                                                                                                    |
| :---                                              | :---                                                                                                                                     |
| `recommend` prints `no token is currently in use` | Log in with a token, such as `oc login -u kubeadmin`, instead of the installer's `kubeconfig`, to include the alert checks               |
| No updates are listed                             | Check the channel with `oc get clusterversion -o jsonpath='{.items[0].spec.channel}'`. A disconnected cluster needs the release mirrored |
| The update stops at a percentage                  | Run `oc adm upgrade status --details=all` and `oc get co` to find the Operator that is progressing or degraded, then read its conditions |
| A node stays `SchedulingDisabled`                 | The drain is blocked. Run `oc get pdb -A` and look for `0` allowed disruptions, and check for VMs that cannot live-migrate               |
| A node does not come back after the reboot        | Open the server's BMC console and check the boot. Then run `oc describe mcp worker` or `oc describe mcp master`                          |
| A pool shows `DEGRADED` `True`                    | Run `oc describe mcp <pool>` and read the message. A failed `MachineConfig`, such as a bad file, blocks the pool                         |
| A VM migration fails                              | Run `oc describe vmim -A` for the reason. Check that its disks are ReadWriteMany and the target node has capacity                        |

If the update cannot finish, collect data for a support case:

```shell
oc adm must-gather
oc get clusterversion -o yaml > clusterversion.yaml
```

## More information

- [Understanding OpenShift updates](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/updating_clusters/understanding-openshift-updates-1) — channels, conditional updates, how the update proceeds, and estimating its duration.
- [Preparing to update a cluster](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/updating_clusters/preparing-to-update-a-cluster) — update risks, `oc adm upgrade recommend`, and best practices for alerts, spare capacity, and pod disruption budgets.
- [Performing a cluster update](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/updating_clusters/performing-a-cluster-update) — web console and CLI procedures, `oc adm upgrade status`, Control Plane Only updates, and canary rollouts.
- [Troubleshooting a cluster update](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/updating_clusters/troubleshooting-a-cluster-update) — gathering logs and the cluster version history for a support case.
- [Control plane backup and restore](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/backup_and_restore/control-plane-backup-and-restore) — backing up etcd and restoring to an earlier cluster state.
