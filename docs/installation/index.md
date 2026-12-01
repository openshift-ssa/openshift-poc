# Installation

How to install an OpenShift 5 cluster, from choosing an install method to verifying the deployed cluster.

!!! warning "Complete the prerequisites worksheet before you install"

    Fill in every value in the [prerequisites worksheet](../prerequisites/prerequisites.docx) before you start either installer. Both installers ask for these values, and some, such as the cluster name, base domain, and machine network, cannot be changed after the install.

- [Assisted Installer](assisted-installer.md): create the cluster in the Hybrid Cloud Console, boot the nodes from a discovery ISO, and install
- [Agent-based Installer](agent-based-installer.md): build an agent ISO from `install-config.yaml` and `agent-config.yaml` on the installation host, and install
- [Disconnected install](disconnected.md): an Agent-based install without internet access, from a mirror registry filled with `oc mirror` or a pull-through cache such as Artifactory or Nexus
