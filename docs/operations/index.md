# Operations

Day-2 operation of an OpenShift 5 cluster: updating the cluster, adding worker nodes, and testing node failure.

- [Cluster update](cluster-upgrade.md): update the cluster to a new patch or minor release while workloads keep running
- [Add a worker node](add-worker-node.md): add a worker to the running cluster from a node ISO built with `oc adm node-image`
- [Node failure simulation](node-failure.md): power off a worker and watch a Deployment, a StatefulSet, and a VM recover through Workload Availability
