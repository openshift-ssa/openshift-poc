# Workload availability

Install Workload Availability for Red Hat OpenShift before OpenShift Virtualization. By default, virtual machines (VMs) on a failed node are not restarted on another node. The Node Health Check Operator detects the failed node and triggers a remediation Operator. The remediation Operator reboots or fences the node, and then VMs with `runStrategy: Always` restart on the healthy workers. The Node Maintenance Operator handles planned maintenance.

| Operator                        | Role                                                                    |
| :---                            | :---                                                                    |
| Node Health Check (NHC)         | Watches node conditions and starts remediation when a node is unhealthy |
| Self Node Remediation (SNR)     | Reboots the unhealthy node from the node itself. No BMC access needed   |
| Fence Agents Remediation (FAR)  | Power-cycles the unhealthy node through its BMC over IPMI or Redfish    |
| Node Maintenance Operator (NMO) | Cordons and drains a node for planned maintenance                       |

This page uses Workload Availability 5.8-0, the release aligned with OpenShift 5.0. All Operators install to the `openshift-workload-availability` namespace.

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- You have chosen a remediation Operator:
    - **Self Node Remediation:** use when the BMCs are not reachable from the cluster.
    - **Fence Agents Remediation:** the fastest recovery. Use when the BMCs are reachable from the pod network. Required with hyperconverged storage, such as OpenShift Data Foundation on the workers.
- For Fence Agents Remediation, you have the BMC IP address and credentials for each node from the [prerequisites worksheet](../prerequisites/prerequisites.docx). The nodes, not only the installation host, must reach the BMCs on 623/UDP for IPMI or 443/TCP for Redfish. See the [Networking prerequisites](../prerequisites/networking.md) page.

## 1. Install the Operators

Install the Node Health Check Operator, the Node Maintenance Operator, and your remediation Operator. In the web console, for each Operator:

1. Go to **Ecosystem** > **Software Catalog**.
2. Search for the Operator name and click it.
3. Click **Install**. Keep the default installation mode and the `openshift-workload-availability` namespace.
4. For the Node Health Check Operator only, make sure **Console plug-in** is set to **Enable**. The plug-in adds the **NodeHealthChecks** page used in step 3.
5. Click **Install**.

| Operator                          | Install                               |
| :---                              | :---                                  |
| Node Health Check Operator        | Always                                |
| Node Maintenance Operator         | Always                                |
| Self Node Remediation Operator    | If you chose Self Node Remediation    |
| Fence Agents Remediation Operator | If you chose Fence Agents Remediation |

If an Operator already shows under **Ecosystem** > **Installed Operators**, skip it. Confirm that all Operators show `Succeeded`:

```shell
oc get csv -n openshift-workload-availability
oc get pods -n openshift-workload-availability   # all pods Running
```

## 2. Prepare the remediation template

The node health check points to a remediation template that tells the remediation Operator what to do.

=== "Self Node Remediation"

    The Operator creates its templates and configuration for you. Nothing to create. The `self-node-remediation-automatic-strategy-template` template picks the fastest strategy the cluster supports.

    ```shell
    oc get selfnoderemediationtemplate -n openshift-workload-availability
    oc get selfnoderemediationconfig self-node-remediation-config -n openshift-workload-availability
    oc get ds -n openshift-workload-availability   # self-node-remediation-ds runs on every node
    ```

    ??? info "Tuning Self Node Remediation"

        The `self-node-remediation-config` resource holds the timing settings, such as `safeTimeToAssumeNodeRebootedSeconds` and `watchdogFilePath`. The OpenShift Virtualization docs recommend setting `safeTimeToAssumeNodeRebootedSeconds` to the node reboot time plus 20%. Do not create a second config: the Operator ignores any config with another name, and deleting it disables Self Node Remediation.

=== "Fence Agents Remediation"

    Create a `FenceAgentsRemediationTemplate` with the fence agent and the BMC address of each node. Save it as `far-template.yaml`, change the values to match the [prerequisites worksheet](../prerequisites/prerequisites.docx), and apply it.

    ```yaml
    apiVersion: fence-agents-remediation.medik8s.io/v1alpha1
    kind: FenceAgentsRemediationTemplate
    metadata:
      name: fence-agents-remediation-template-fence-ipmilan
      namespace: openshift-workload-availability
    spec:
      template:
        spec:
          agent: fence_ipmilan
          sharedparameters:
            '--action': reboot
            '--lanplus': ''
            '--username': admin
            '--password': <bmc_password>
          nodeparameters:
            '--ip':
              worker0.poc.ocp.example.com: 192.168.10.31
              worker1.poc.ocp.example.com: 192.168.10.32
              worker2.poc.ocp.example.com: 192.168.10.33
    ```

    ```shell
    oc apply -f far-template.yaml
    oc get fartemplate -n openshift-workload-availability
    ```

    | Field              | Value                                                                                                               |
    | :---               | :---                                                                                                                |
    | `agent`            | `fence_ipmilan` for IPMI, or `fence_redfish` for Redfish. Red Hat recommends Redfish when the BMC supports it       |
    | `sharedparameters` | Agent parameters that are the same for every node, such as the user name. `--action` must be `reboot` on bare metal |
    | `nodeparameters`   | Agent parameters that differ per node, keyed by node name from `oc get nodes`                                       |
    | `retrycount`       | Optional. Retries of the fence command. Default `5`                                                                 |
    | `timeout`          | Optional. Timeout of the fence command. Default `60s`                                                               |

    ??? info "Redfish and credentials in secrets"

        The `fence_redfish` agent takes different parameters from `fence_ipmilan`. Check them in the supported fence agents list before you switch. To keep passwords out of the template, use `sharedSecretName` (default `fence-agents-credentials-shared`) and `nodeSecretNames` to point at secrets. See [Configure the Fence Agents Remediation Operator custom resource](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/configure-rhwa_fence_agents_remediation_operator_configure_cr).

## 3. Create the node health check

Create one node health check for the worker nodes. In the web console:

1. Go to **Compute** > **NodeHealthChecks** and click **Create NodeHealthCheck**.
2. Fill in the form with the values below and click **Create**.

| Field                    | Value                                                                                                                                                     |
| :---                     | :---                                                                                                                                                      |
| **Name**                 | `nhc-worker`                                                                                                                                              |
| **Remediator**           | `SelfNodeRemediationTemplate` with `self-node-remediation-automatic-strategy-template`, or `FenceAgentsRemediationTemplate` with the template from step 2 |
| **Nodes**                | `node-role.kubernetes.io/worker`                                                                                                                          |
| **Min healthy**          | `2`. With three workers, at most one worker is remediated at a time                                                                                       |
| **Unhealthy conditions** | `Ready` `False` for `60s`, and `Ready` `Unknown` for `60s`                                                                                                |

Or apply the same check with `oc apply -f nhc-worker.yaml`:

=== "Self Node Remediation"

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

=== "Fence Agents Remediation"

    ```yaml
    apiVersion: remediation.medik8s.io/v1alpha1
    kind: NodeHealthCheck
    metadata:
      name: nhc-worker
    spec:
      minHealthy: 2
      remediationTemplate:
        apiVersion: fence-agents-remediation.medik8s.io/v1alpha1
        kind: FenceAgentsRemediationTemplate
        name: fence-agents-remediation-template-fence-ipmilan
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

??? info "Control plane nodes"

    Never put control plane and worker nodes in the same node health check: the healthy-node count is evaluated wrongly. If you also want to remediate control plane nodes, create a second check with the `node-role.kubernetes.io/control-plane` selector. The Operator remediates at most one control plane node at a time.

## 4. Verify

```shell
oc get nodehealthcheck nhc-worker
oc describe nodehealthcheck nhc-worker   # status and events
```

To test, power off one worker from its BMC and watch the remediation start after the unhealthy duration:

```shell
oc get nodes -w
oc get snr -A   # Self Node Remediation
oc get far -A   # Fence Agents Remediation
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
      nodeName: worker0.poc.ocp.example.com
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

| Symptom                                                    | Check                                                                                                                                                |
| :---                                                       | :---                                                                                                                                                 |
| An Operator install does not reach `Succeeded`             | Check **Ecosystem** > **Installed Operators** for errors, and the pod logs in `openshift-workload-availability`                                      |
| A node is unhealthy but no remediation starts              | Run `oc describe nodehealthcheck nhc-worker`. Fewer healthy nodes than `minHealthy`, or a cluster upgrade in progress, blocks remediation            |
| The node health check is disabled                          | A custom `MachineHealthCheck` exists or the default one was changed. NHC turns itself off to avoid conflicts                                         |
| A remediation resource exists but the node is not rebooted | Check its name matches the node name. Read the remediation Operator logs with `oc logs -n openshift-workload-availability <pod>`                     |
| Fence Agents Remediation fails                             | The BMC is not reachable from the nodes, or the IP address, user, or password is wrong. Check the `fence-agents-remediation-controller-manager` logs |
| The `self-node-remediation-ds` daemon set is not available | Check the `self-node-remediation-controller-manager` logs for errors                                                                                 |

## More information

- [Workload Availability release mapping](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/whats_new-rhwa_rel_notes_mapping_table) — which Workload Availability release matches OpenShift 5.0, and the Operator versions in it.
- [Set up automated detection and node recovery](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/install-rhwa_install_setup) — installing each Workload Availability Operator from the web console or the CLI.
- [Node Health Check Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/discover-rhwa_node_health_check_operator_about) — every `NodeHealthCheck` field, escalating remediations, and control plane rules.
- [Create a node health check](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/administer-rhwa_node_health_check_operator_create_node_health_check) — the web console form, field by field.
- [Configure the Self Node Remediation Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/configure-rhwa_self_node_remediation_operator_configure) — remediation strategies, watchdog devices, and timing settings.
- [Configure the Fence Agents Remediation Operator](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/configure-rhwa_fence_agents_remediation_operator_configure) — template fields, fencing actions, and remediation strategies.
- [Verify supported fence agents](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/observe-rhwa_fence_agents_remediation_operator_supported_agents) — the fence agents available for each hardware vendor.
- [Set a node to maintenance mode](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/administer-rhwa_set_node_to_maintenance_mode) — starting, checking, and ending node maintenance.
- [Troubleshoot operator setup and node remediation issues](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/5.8-0/troubleshoot-rhwa_troubleshoot_issues) — fixes for each Operator and how to gather data for support.
- [Virtual machine recovery from node failures](https://docs.redhat.com/en/documentation/openshift_container_platform/5.0/html/virtualization/postinstallation-configuration#virt-vm-recovery-from-node-failures) — OpenShift Virtualization guidance on run strategies, health check durations, choosing SNR or FAR, and failover capacity.
