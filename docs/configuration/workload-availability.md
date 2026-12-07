# Workload availability

Install Workload Availability for Red Hat OpenShift before OpenShift Virtualization. By default, virtual machines (VMs) on a failed node are not restarted on another node. The Node Health Check Operator detects the failed node, and the Self Node Remediation Operator reboots it, and then VMs with `runStrategy: Always` restart on the healthy workers. The Node Maintenance Operator handles planned maintenance.

| Operator                        | Role                                                                    |
| :---                            | :---                                                                    |
| Node Health Check (NHC)         | Watches node conditions and starts remediation when a node is unhealthy |
| Self Node Remediation (SNR)     | Reboots the unhealthy node from the node itself. No BMC access needed   |
| Node Maintenance Operator (NMO) | Cordons and drains a node for planned maintenance                       |

This page uses Workload Availability 5.8-0, the release aligned with OpenShift 5.0. All Operators install to the `openshift-workload-availability` namespace.

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- The nodes have a hardware watchdog device, which gives the fastest safe reboot. Without one, Self Node Remediation uses a software reboot.

!!! warning "Self Node Remediation and OpenShift Data Foundation"

    This POC uses Self Node Remediation only. The OpenShift Virtualization docs say not to use it with hyperconverged storage, such as OpenShift Data Foundation on the workers, because a node that loses API access can reboot and affect storage protection. With ODF on the workers, keep **Min healthy** at `2` so that only one worker is remediated at a time, and see [Virtual machine recovery from node failures](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/postinstallation-configuration#virt-vm-recovery-from-node-failures).

## 1. Install the Operators

Install the Node Health Check Operator, the Self Node Remediation Operator, and the Node Maintenance Operator. In the web console, for each Operator:

1. Go to **Ecosystem** > **Software Catalog**.
2. Search for the Operator name and click it.
3. Click **Install**. Keep the default installation mode and the `openshift-workload-availability` namespace.
4. For the Node Health Check Operator only, make sure **Console plug-in** is set to **Enable**. The plug-in adds the **NodeHealthChecks** page used in step 3.
5. Click **Install**.

If an Operator already shows under **Ecosystem** > **Installed Operators**, skip it. Confirm that all Operators show `Succeeded`:

```shell
oc get csv -n openshift-workload-availability
oc get pods -n openshift-workload-availability   # all pods Running
```

## 2. Prepare the remediation template

The node health check points to a remediation template. The Self Node Remediation Operator creates its templates and configuration for you, so there is nothing to create. The `self-node-remediation-automatic-strategy-template` template picks the fastest strategy the cluster supports.

```shell
oc get selfnoderemediationtemplate -n openshift-workload-availability
oc get selfnoderemediationconfig self-node-remediation-config -n openshift-workload-availability
oc get ds -n openshift-workload-availability   # self-node-remediation-ds runs on every node
```

!!! info "Tuning Self Node Remediation"

    The `self-node-remediation-config` resource holds the timing settings, such as `safeTimeToAssumeNodeRebootedSeconds` and `watchdogFilePath`. The OpenShift Virtualization docs recommend setting `safeTimeToAssumeNodeRebootedSeconds` to the node reboot time plus 20%. Do not create a second config: the Operator ignores any config with another name, and deleting it disables Self Node Remediation.

## 3. Create the node health check

Create one node health check for the worker nodes. In the web console:

1. Go to **Compute** > **NodeHealthChecks** and click **Create NodeHealthCheck**.
2. Fill in the form with the values below and click **Create**.

| Field                    | Value                                                                                                          |
| :---                     | :---                                                                                                           |
| **Name**                 | `nhc-worker`                                                                                                   |
| **Remediator template**  | `SelfNodeRemediationTemplate`, instance `self-node-remediation-automatic-strategy-template`                    |
| **Nodes**                | `node-role.kubernetes.io/worker`                                                                               |
| **Threshold mode**       | **Min healthy**, with a threshold value of `2`. With three workers, at most one worker is remediated at a time |
| **Unhealthy conditions** | `Ready` `False` for `60s`, and `Ready` `Unknown` for `60s`                                                     |

Or apply the same check with `oc apply -f nhc-worker.yaml`:

```yaml
apiVersion: remediation.medik8s.io/v1alpha1
kind: NodeHealthCheck
metadata:
  name: nhc-worker
spec:
  minHealthy: 2
  remediationTemplate:
    apiVersion: self-node-remediation.medik8s.io/v1alpha1
    kind: SelfNodeRemediationTemplate
    name: self-node-remediation-automatic-strategy-template
    namespace: openshift-workload-availability
  selector:
    matchExpressions:
      - key: node-role.kubernetes.io/worker
        operator: Exists
  unhealthyConditions:
    - type: Ready
      status: "False"
      duration: 60s
    - type: Ready
      status: Unknown
      duration: 60s
```

The OpenShift Virtualization docs recommend these durations. Shorter durations recover VMs faster but risk rebooting a node that would have recovered on its own.

| Environment  | Duration        |
| :---         | :---            |
| Critical     | 30–60 seconds   |
| Standard     | 60–180 seconds  |
| Conservative | 180–360 seconds |

!!! info "Control plane nodes"

    Never put control plane and worker nodes in the same node health check: the healthy-node count is evaluated wrongly. If you also want to remediate control plane nodes, create a second check with the `node-role.kubernetes.io/control-plane` selector. The Operator remediates at most one control plane node at a time.

## 4. Verify

```shell
oc get nodehealthcheck nhc-worker
oc describe nodehealthcheck nhc-worker   # status and events
```

To test, power off one worker from its BMC and watch the remediation start after the unhealthy duration:

```shell
oc get nodes -w
oc get selfnoderemediation -A
```

## Node maintenance

Put a node into maintenance before hardware work. The Operator cordons the node and evicts its pods. VMs with a live migration eviction strategy move to another node. Other pods and VMs are deleted and recreated elsewhere.

=== "Web console"

    1. Go to **Ecosystem** > **Installed Operators** and click **Node Maintenance Operator**.
    2. On the **Node Maintenance** tab, click **Create NodeMaintenance**.
    3. In the form or YAML view, set the node name and a reason, and click **Create**.
    4. Wait for the **Status** column to show `Succeeded`.

    To end maintenance, on the **Node Maintenance** tab, click the options menu of the resource and select **Delete NodeMaintenance**.

=== "CLI"

    Save as `nm-worker0.yaml`:

    ```yaml
    apiVersion: nodemaintenance.medik8s.io/v1beta1
    kind: NodeMaintenance
    metadata:
      name: nm-worker0
    spec:
      nodeName: worker0
      reason: "NIC replacement"
    ```

    ```shell
    oc apply -f nm-worker0.yaml
    oc get nm nm-worker0 -o yaml   # status.phase Succeeded, drainProgress 100
    ```

    To end maintenance, delete the resource. The node becomes schedulable again:

    ```shell
    oc delete -f nm-worker0.yaml
    ```

## Troubleshooting

| Symptom                                                    | Check                                                                                                                                     |
| :---                                                       | :---                                                                                                                                      |
| An Operator install does not reach `Succeeded`             | Check **Ecosystem** > **Installed Operators** for errors, and the pod logs in `openshift-workload-availability`                           |
| A node is unhealthy but no remediation starts              | Run `oc describe nodehealthcheck nhc-worker`. Fewer healthy nodes than `minHealthy`, or a cluster upgrade in progress, blocks remediation |
| The node health check is disabled                          | A custom `MachineHealthCheck` exists or the default one was changed. NHC turns itself off to avoid conflicts                              |
| A remediation resource exists but the node is not rebooted | Check its name matches the node name. Read the Self Node Remediation logs with `oc logs -n openshift-workload-availability <pod>`         |
| The `self-node-remediation-ds` daemon set is not available | Check the `self-node-remediation-controller-manager` logs for errors                                                                      |

## More information

- [Workload Availability release mapping](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/whats_new-rhwa_rel_notes_mapping_table) — which Workload Availability release matches OpenShift 5.0, and the Operator versions in it.
- [Set up automated detection and node recovery](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/install-rhwa_install_setup) — installing each Workload Availability Operator from the web console or the CLI.
- [Node Health Check Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/discover-rhwa_node_health_check_operator_about) — every `NodeHealthCheck` field, escalating remediations, and control plane rules.
- [Create a node health check](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/administer-rhwa_node_health_check_operator_create_node_health_check) — the web console form, field by field.
- [Configure the Self Node Remediation Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/configure-rhwa_self_node_remediation_operator_configure) — remediation strategies, watchdog devices, and timing settings.
- [Set a node to maintenance mode](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/administer-rhwa_set_node_to_maintenance_mode) — starting, checking, and ending node maintenance.
- [Troubleshoot operator setup and node remediation issues](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/troubleshoot-rhwa_troubleshoot_issues) — fixes for each Operator and how to gather data for support.
- [Virtual machine recovery from node failures](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/postinstallation-configuration#virt-vm-recovery-from-node-failures) — OpenShift Virtualization guidance on run strategies, health check durations, Self Node Remediation with hyperconverged storage, and failover capacity.
