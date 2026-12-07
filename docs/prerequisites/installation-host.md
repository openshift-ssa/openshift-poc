# Installation host

The installation host is the machine the POC team works from: it stores the install files, holds the ISO image the nodes boot from, and runs `oc` against the cluster after installation. Use a dedicated, shared Red Hat Enterprise Linux (RHEL) 10 Workstation host so the POC team does not depend on any one laptop.

The software you need depends on the install method. The **Assisted Installer** runs in the Red Hat Hybrid Cloud Console, so the host only needs a browser and a few tools to work with the finished cluster. The **Agent-based Installer** runs entirely on the host, so it also needs `openshift-install` and `nmstatectl` to build the boot ISO.

!!! question "Do I need an installation host?"

    No, as long as the computer you work from can install the tools on this page without opening tickets. Optional tools such as `helm`, `kustomize`, or `istioctl` are only needed for specific workloads. **A shared RHEL 10 Workstation host is still the best choice, so work does not stop if a laptop is unavailable.**

## Host requirements

| Item             | Recommendation                                                                                             |
| :---             | :---                                                                                                       |
| Operating system | RHEL 10 Workstation (recommended) or RHEL 9. macOS and Windows work for the Assisted Installer; see below. |
| CPU and memory   | 4 vCPU, 8 GB RAM                                                                                           |
| Disk             | 100 GB free, for tools, install directories, and ISO images                                                |
| Network access   | The cluster machine network, the node BMCs if you boot ISOs over virtual media, and the internet           |

## Software by install method

| Software            | Used for                                                                     | Assisted Installer | Agent-based Installer |
| :---                | :---                                                                         | :---:              | :---:                 |
| Web browser         | Creating the cluster and downloading the discovery ISO in the console        | Required           | Optional              |
| `oc`                | Managing the cluster from the command line                                   | Required           | Required              |
| `openshift-install` | Creating the agent ISO and monitoring the install                            | Not used           | Required              |
| `nmstatectl`        | Validating the static network configuration in `agent-config.yaml`           | Not used           | Required              |
| `git`               | Keeping install files and cluster configuration under version control        | Required           | Required              |
| `podman`            | Running containers on the host, such as disk performance checks              | Required           | Required              |
| `jq`                | Reading JSON output from `oc`, the installer, and the Assisted Installer API | Required           | Required              |
| `ssh`, `ssh-keygen` | Creating the SSH key for the nodes and logging in to them as `core`          | Required           | Required              |

OpenSSH (`ssh` and `ssh-keygen`) is included with macOS and Windows 10 and 11. On RHEL it comes from the `openssh-clients` package.

## Supported operating systems

| Operating system               | Assisted Installer | Agent-based Installer                  |
| :---                           | :---:              | :---                                   |
| RHEL 9 or 10                   | Yes                | Yes                                    |
| macOS (Intel or Apple silicon) | Yes                | Use a Linux VM or the shared RHEL host |
| Windows 10 or 11               | Yes                | Use WSL 2 with RHEL or Fedora          |

Red Hat publishes `oc` for Linux, macOS, and Windows, and `openshift-install` for Linux and macOS only. The Agent-based Installer also needs `nmstatectl`, which Red Hat documents only on RHEL, so build the agent ISO from a Linux environment.

## Install the software

Select your install method, then your operating system.

=== "Assisted Installer"

    The cluster is created and installed from [console.redhat.com](https://console.redhat.com/openshift/assisted-installer/clusters/~new). The host needs internet access to `console.redhat.com` and `mirror.openshift.com`. After installation, download the cluster's `kubeconfig` file from the console to log in with `oc`.

    === "RHEL"

        1. Install the packages. The host must be registered with Red Hat Subscription Management.

            ```shell
            sudo dnf install -y git podman jq openssh-clients
            ```

        2. Download `oc`, verify the checksum, and extract it to `~/bin`, which is on the `PATH` by default on RHEL:

            ```shell
            MIRROR=https://mirror.openshift.com/pub/openshift-v4/clients/ocp/stable-{{ ocp_version }}
            mkdir -p ~/bin ~/downloads && cd ~/downloads

            curl -LO ${MIRROR}/openshift-client-linux.tar.gz
            curl -LO ${MIRROR}/sha256sum.txt
            sha256sum --check --ignore-missing sha256sum.txt

            tar -xzf openshift-client-linux.tar.gz -C ~/bin oc kubectl
            ```

        3. Verify the tools:

            ```shell
            oc version --client
            git --version
            podman --version
            jq --version
            ```

    === "macOS"

        1. Install the packages with [Homebrew](https://brew.sh/), then start the Podman virtual machine:

            ```shell
            brew install git jq podman
            podman machine init
            podman machine start
            ```

        2. Download `oc`, verify the checksum, and extract it to `~/bin`. Use `openshift-client-mac-arm64.tar.gz` on Apple silicon and `openshift-client-mac.tar.gz` on Intel.

            ```shell
            MIRROR=https://mirror.openshift.com/pub/openshift-v4/clients/ocp/stable-{{ ocp_version }}
            FILE=openshift-client-mac-arm64.tar.gz
            mkdir -p ~/bin ~/downloads && cd ~/downloads

            curl -LO ${MIRROR}/${FILE}
            curl -LO ${MIRROR}/sha256sum.txt
            grep " ${FILE}$" sha256sum.txt | shasum -a 256 -c -

            tar -xzf ${FILE} -C ~/bin oc kubectl
            echo 'export PATH="$HOME/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
            ```

        3. Verify the tools:

            ```shell
            oc version --client
            git --version
            podman --version
            jq --version
            ```

    === "Windows"

        Run these commands in PowerShell.

        1. Install the packages with `winget`, then start the Podman virtual machine:

            ```powershell
            winget install --id Git.Git -e
            winget install --id jqlang.jq -e
            winget install --id RedHat.Podman -e
            podman machine init
            podman machine start
            ```

            Open a new PowerShell window after installing so the new commands are on the `PATH`.

        2. Download `oc`, verify the checksum, extract it to `$HOME\bin`, and add that folder to your user `PATH`:

            ```powershell
            $Mirror = "https://mirror.openshift.com/pub/openshift-v4/clients/ocp/stable-{{ ocp_version }}"
            New-Item -ItemType Directory -Force "$HOME\bin", "$HOME\downloads" | Out-Null
            Set-Location "$HOME\downloads"

            Invoke-WebRequest "$Mirror/openshift-client-windows.zip" -OutFile openshift-client-windows.zip
            Invoke-WebRequest "$Mirror/sha256sum.txt" -OutFile sha256sum.txt
            $Expected = (Select-String -Path sha256sum.txt -Pattern 'openshift-client-windows\.zip$').Line.Split(' ')[0]
            (Get-FileHash openshift-client-windows.zip -Algorithm SHA256).Hash -eq $Expected

            Expand-Archive openshift-client-windows.zip -DestinationPath "$HOME\bin" -Force
            $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
            [Environment]::SetEnvironmentVariable("Path", "$UserPath;$HOME\bin", "User")
            ```

            The checksum line must print `True`. The Windows archive contains `oc.exe` only; use `oc` wherever other guides use `kubectl`.

        3. Open a new PowerShell window and verify the tools:

            ```powershell
            oc version --client
            git --version
            podman --version
            jq --version
            ```

=== "Agent-based Installer"

    The boot ISO is built on the host, so the host needs internet access to `mirror.openshift.com`, `quay.io`, and `registry.redhat.io`. The install writes the cluster's `kubeconfig` file to `<install_dir>/auth/kubeconfig`.

    !!! note "macOS and Windows"

        Run these steps in a RHEL or Fedora environment: on Windows, use [WSL 2](https://learn.microsoft.com/windows/wsl/install) with a RHEL or Fedora distribution; on macOS, use a Linux virtual machine or the shared RHEL installation host. On Fedora, skip the subscription requirement.

    1. Install the packages, including `nmstatectl`. On RHEL, the host must be registered with Red Hat Subscription Management.

        ```shell
        sudo dnf install -y git podman jq openssh-clients /usr/bin/nmstatectl
        ```

    2. Download `oc` and `openshift-install`, verify the checksums, and extract them to `~/bin`, which is on the `PATH` by default on RHEL and Fedora:

        ```shell
        MIRROR=https://mirror.openshift.com/pub/openshift-v4/clients/ocp/stable-{{ ocp_version }}
        mkdir -p ~/bin ~/downloads && cd ~/downloads

        curl -LO ${MIRROR}/openshift-client-linux.tar.gz
        curl -LO ${MIRROR}/openshift-install-linux.tar.gz
        curl -LO ${MIRROR}/sha256sum.txt
        sha256sum --check --ignore-missing sha256sum.txt

        tar -xzf openshift-client-linux.tar.gz -C ~/bin oc kubectl
        tar -xzf openshift-install-linux.tar.gz -C ~/bin openshift-install
        ```

        The `openshift-install` version determines the OpenShift version that gets installed. To pin a specific release instead of the latest, replace `stable-{{ ocp_version }}` with the exact release, in the form `{{ ocp_version }}.x`.

    3. Verify the tools:

        ```shell
        oc version --client
        openshift-install version
        nmstatectl --version
        git --version
        podman --version
        jq --version
        ```

Optionally, enable tab completion for `oc`. Run `oc completion --help` for zsh and PowerShell instructions.

```shell
oc completion bash | sudo tee /etc/bash_completion.d/oc > /dev/null
```

## Optional tools

Install these only when a POC workload needs them.

| Tool         | Used for                                                                            | Where to get it                                                                                                                                                      |
| :---         | :---                                                                                | :---                                                                                                                                                                 |
| `helm`       | Installing applications from Helm charts                                            | [Red Hat mirror: Helm](https://mirror.openshift.com/pub/openshift-v4/clients/helm/latest/)                                                                           |
| `kustomize`  | Applying Kustomize overlays                                                         | Built into `oc`: use `oc kustomize` or `oc apply -k`                                                                                                                 |
| `istioctl`   | Troubleshooting OpenShift Service Mesh                                              | [Red Hat mirror: Service Mesh](https://mirror.openshift.com/pub/cgw/servicemesh/latest/)                                                                             |
| AI assistant | Searching the Red Hat docs and inspecting the cluster through MCP, run from `~/poc` | Only an assistant your organization has approved. See [Red Hat documentation MCP](../red-hat-docs-mcp.md) and [OpenShift MCP server](../configuration/mcp-server.md) |

!!! info "Disconnected install"

    A [disconnected install](../installation/disconnected.md) with a mirror registry also needs `oc-mirror` on a host that reaches the internet. Download it from the [Hybrid Cloud Console downloads](https://console.redhat.com/openshift/downloads) page, under **OpenShift disconnected installation tools**.

## Visual Studio Code

Use [Visual Studio Code](https://code.visualstudio.com/) (VS Code) to edit install files and manifests. With the Remote - SSH extension, you can run VS Code on your laptop and edit files directly on the installation host, so everything stays in one shared place.

Install VS Code on a RHEL or Fedora workstation:

```shell
sudo rpm --import https://packages.microsoft.com/keys/microsoft.asc
echo -e "[code]\nname=Visual Studio Code\nbaseurl=https://packages.microsoft.com/yumrepos/vscode\nenabled=1\nautorefresh=1\ntype=rpm-md\ngpgcheck=1\ngpgkey=https://packages.microsoft.com/keys/microsoft.asc" | sudo tee /etc/yum.repos.d/vscode.repo > /dev/null
sudo dnf install -y --refresh code
```

On macOS or Windows, download the installer from the [VS Code download page](https://code.visualstudio.com/download).

Recommended extensions:

| Extension      | ID                                            | Used for                                                        |
| :---           | :---                                          | :---                                                            |
| YAML (Red Hat) | `redhat.vscode-yaml`                          | Validation and autocompletion for Kubernetes and OpenShift YAML |
| Kubernetes     | `ms-kubernetes-tools.vscode-kubernetes-tools` | Browsing cluster resources and applying manifests               |
| Remote - SSH   | `ms-vscode-remote.remote-ssh`                 | Editing files on the installation host from your laptop         |

Install them from the command line:

```shell
code --install-extension redhat.vscode-yaml
code --install-extension ms-kubernetes-tools.vscode-kubernetes-tools
code --install-extension ms-vscode-remote.remote-ssh
```

## More information

- [Agent-based Installer: installing a cluster with customizations](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/installing_an_on-premise_cluster_with_the_agent-based_installer/installing-with-agent-based-installer) — where to download the installer, and the `nmstatectl` dependency.
- [Assisted Installer: prerequisites](https://docs.redhat.com/en/documentation/assisted_installer_for_openshift_container_platform/2026/html/installing_openshift_container_platform_with_the_assisted_installer/prerequisites) — what you need before starting an Assisted Installer install.
- [Red Hat Hybrid Cloud Console: downloads](https://console.redhat.com/openshift/downloads) — all OpenShift command-line tools and your pull secret.
- [OpenShift {{ ocp_version }} clients on the Red Hat mirror](https://mirror.openshift.com/pub/openshift-v4/clients/ocp/stable-{{ ocp_version }}/) — every client and installer build, with checksums.
- [VS Code on Linux](https://code.visualstudio.com/docs/setup/linux) — Microsoft's install instructions for other Linux distributions.
