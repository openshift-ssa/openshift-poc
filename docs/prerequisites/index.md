# Prerequisites

Requirements to meet before you install OpenShift 5, including infrastructure, networking, DNS, access, and the systems the cluster connects to after the install.

!!! tip "Prerequisites worksheet"

    Download the [prerequisites worksheet](prerequisites.docx) (Word) to record everything on these pages: the installation host, hardware and BMCs, the network plan, DNS, firewall, internet access, proxy, storage, and the disconnected registry if you use one, plus the values the Configuration pages need: additional networks, the identity provider, the secret store, certificates, and the vCenter migration source. Share it with the server, network, DNS, firewall, and storage teams, and track each request to completion.

- [Hardware](hardware.md): node counts, CPU, memory, disks, NICs, BIOS settings, and how to read each node's hardware details
- [Storage](storage.md): storage options, capacity for platform services, external array details
- [Networking](networking.md): IP and node plan, network decisions, DNS, firewall, internet, and proxy
- [Integrations](integrations.md): accounts, certificates, and firewall rules for the identity provider, secret store, PKI, vCenter, and the data plane switch ports
- [Installation host](installation-host.md): host requirements and how to install the required tools

## Order of work

Start the requests with the longest lead times first. Everything in this list must be done before you start either installer, except the integrations, which must be ready before you reach the matching Configuration page.

1. **Red Hat account:** confirm you can log in to [console.redhat.com](https://console.redhat.com/openshift) with an account that has an OpenShift subscription or trial, and download the [pull secret](https://console.redhat.com/openshift/install/pull-secret). A new subscription or trial can take days.
2. **Hardware and storage:** choose a [storage option](storage.md#choose-a-storage-option) first, because software-defined storage adds secondary disks, CPU, and memory to every worker. Then confirm the six nodes meet the [sizing](hardware.md#cluster-node-sizing), set the [BIOS settings](hardware.md#bios-settings), and get BMC access to every node.
3. **Hardware details:** boot each node from the RHEL ISO and [record its NICs, MAC addresses, and disks](hardware.md#gather-hardware-details) in the [prerequisites worksheet](prerequisites.docx). The network plan and the switch port requests need them.
4. **Network requests:** fill in the [network plan](networking.md#cluster-network-planning), then send the [DNS, firewall, internet access, and proxy requests](networking.md#requests-for-other-teams) and the switch port configuration.
5. **Integration requests:** send the [account, certificate, and firewall requests](integrations.md) for the integrations the POC uses.
6. **Installation host:** set up the [installation host](installation-host.md) and install the tools for your install method.
7. **Storage details:** for an external array, gather the [array and protocol details](storage.md#external-array) from the storage team.
8. **Verify:** run the [network checks](networking.md#verify) from the installation host. When they pass and the [prerequisites worksheet](prerequisites.docx) is complete, go to [Installation](../installation/index.md).

!!! info "Disconnected POC"

    If the nodes cannot reach the internet, also send the registry requests in the **Disconnected install** box of [Networking](networking.md#requests-for-other-teams) with step 4, and prepare the [mirror registry or pull-through cache](../installation/disconnected.md#1-prepare-the-registry) before step 8.
