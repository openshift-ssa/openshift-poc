# Disconnected install

In a disconnected install, the nodes cannot reach the internet, so every container image comes from a registry inside your network. Use the [Agent-based Installer](agent-based-installer.md); the Assisted Installer needs internet access. This page covers what changes: preparing the registry, the extra fields in `install-config.yaml`, and the configuration after the install. Everything else follows the Agent-based Installer page.

## Choose a registry option

| Option                      | How it works                                                                                                                          | Internet access                                                      | Use when                                                                                                    |
| :---                        | :---                                                                                                                                  | :---                                                                 | :---                                                                                                        |
| Mirror registry (oc-mirror) | You copy the release and Operator images into a registry in advance with `oc mirror`. Only the images you select are available        | None in the cluster network. Copy images in through a disk if needed | The network is fully air-gapped, or you must control exactly which images enter it                          |
| Pull-through cache          | A remote (proxy) repository in Artifactory or Nexus fetches each image from Red Hat the first time a node asks for it, then caches it | The cache needs outbound HTTPS to `quay.io` and `registry.redhat.io` | Your organization already runs Artifactory or Nexus with internet egress, and the nodes may only talk to it |

Both options give the cluster the same thing: a registry host that serves Red Hat images under a different name. The installer and the cluster redirect image pulls to it with image digest and image tag mirror rules.

## Before you start

- Complete the [Prerequisites](../prerequisites/index.md) and fill in the disconnected rows of the [prerequisites worksheet](../prerequisites/prerequisites.docx). DNS and NTP must be served from inside your network.
- The registry has a DNS name that the nodes and the installation host resolve, such as `registry.ocp.example.com`, and a TLS certificate. Get its CA certificate as a PEM file, such as `~/poc/registry-ca.pem`. For a new mirror registry, step 1 creates it.
- The firewall lets every node and the installation host reach the registry port, such as TCP 8443 for the mirror registry.
- The installation host trusts the registry CA, because `openshift-install` reads release content from the registry: `sudo cp ~/poc/registry-ca.pem /etc/pki/ca-trust/source/anchors/ && sudo update-ca-trust`.
- The installation host has `oc`, `openshift-install`, and `nmstatectl`, as on the [Installation host](../prerequisites/installation-host.md) page. On a fully air-gapped network, download them on a connected machine and carry them in with the images.
- You have your pull secret from the [Hybrid Cloud Console](https://console.redhat.com/openshift/install/pull-secret), saved as `~/poc/pull-secret.txt`.

!!! warning "The installer version decides the release"

    `openshift-install` installs the release it was built for. Mirror or cache that exact release. Check it with `openshift-install version`; the `release image` line shows the version and digest.

## 1. Prepare the registry

=== "Mirror registry (oc-mirror)"

    Run the steps on a host that can reach both the internet and the registry. On a fully air-gapped network, run the mirror-to-disk step on a connected host, carry the archive in, and run disk-to-mirror inside.

    **Install the mirror registry.** Skip this if you already have a registry, such as Red Hat Quay, Harbor, or Artifactory with a local Docker repository. The mirror registry for Red Hat OpenShift is included with the subscription. It needs RHEL 9 or later, Podman 4.4 or later, a fully qualified host name, and at least 50 GB of disk; plan for up to 1 TB if you mirror several releases and Operators. Download `mirror-registry-amd64.tar.gz` from the [Hybrid Cloud Console downloads](https://console.redhat.com/openshift/downloads#tool-mirror-registry) page.

    ```shell
    tar -xzf mirror-registry-amd64.tar.gz && chmod +x mirror-registry
    sudo ./mirror-registry install \
      -data-dir /var/lib/quay \
      -hostname registry.ocp.example.com \
      -image-archive image-archive.tar     # needed only on an air-gapped host

    sudo cp /var/lib/quay/ssl.cert ~/poc/registry-ca.pem && sudo chown $USER ~/poc/registry-ca.pem
    sudo cp /var/lib/quay/ssl.cert /etc/pki/ca-trust/source/anchors/registry.pem && sudo update-ca-trust
    sudo cat /var/lib/quay/auth/admin-password    # the admin password
    ```

    The registry listens on port 8443 and runs as the `quay.service` systemd service. It is a single-node registry for installing clusters, not a production registry.

    **Install oc-mirror** on the connected host. Download the **OpenShift Client (oc) mirror plugin** from the [downloads](https://console.redhat.com/openshift/downloads) page, under **OpenShift disconnected installation tools**:

    ```shell
    tar -xzf oc-mirror.tar.gz && chmod +x oc-mirror && mv oc-mirror ~/bin/
    oc mirror --v2 --help
    ```

    **Add the registry credentials** to the file oc-mirror reads, which starts as your pull secret:

    ```shell
    mkdir -p $XDG_RUNTIME_DIR/containers
    jq . ~/poc/pull-secret.txt > $XDG_RUNTIME_DIR/containers/auth.json
    podman login --authfile $XDG_RUNTIME_DIR/containers/auth.json -u admin registry.ocp.example.com:8443
    ```

    **Create the image set configuration.** Set `minVersion` and `maxVersion` to the version that `openshift-install version` reports, and list the Operators the POC uses. Find package names with `oc mirror list operators --catalog=registry.redhat.io/redhat/redhat-operator-index:v{{ ocp_version }} --v2`. oc-mirror v2 does not add dependencies, so also list every package an Operator depends on, such as the ODF packages below; check the Operator's documentation for its list. Also add the packages for the other Operators you install from the Configuration and Workloads pages, such as cert-manager, External Secrets, Workload Availability, and the Vertical Pod Autoscaler. Save it as `imageset-config.yaml`:

    ```yaml
    kind: ImageSetConfiguration
    apiVersion: mirror.openshift.io/v2alpha1
    mirror:
      platform:
        channels:
          - name: stable-{{ ocp_version }}
            minVersion: {{ ocp_version }}.x
            maxVersion: {{ ocp_version }}.x
        graph: true
      operators:
        - catalog: registry.redhat.io/redhat/redhat-operator-index:v{{ ocp_version }}
          packages:
            - name: kubernetes-nmstate-operator
            - name: odf-operator                # ODF and its dependencies
            - name: odf-dependencies
            - name: ocs-operator
            - name: mcg-operator
            - name: odf-csi-addons-operator
            - name: ocs-client-operator
            - name: odf-prometheus-operator
            - name: recipe
            - name: rook-ceph-operator
            - name: cephcsi-operator
            - name: odf-external-snapshotter-operator
            - name: ocs-tls-profiles
            - name: local-storage-operator
            - name: kubevirt-hyperconverged
            - name: mtv-operator
      additionalImages:
        - name: registry.access.redhat.com/ubi10/httpd-24:latest
    ```

    **Mirror the images.** Run the commands that match your network:

    ```shell
    # Mirror to mirror: the host reaches the internet and the registry
    oc mirror -c imageset-config.yaml --workspace file://$HOME/poc/mirror \
      docker://registry.ocp.example.com:8443 --v2

    # Air-gapped: mirror to disk on the connected host ...
    oc mirror -c imageset-config.yaml file://$HOME/poc/mirror --v2
    # ... carry ~/poc/mirror and imageset-config.yaml inside, then disk to mirror
    oc mirror -c imageset-config.yaml --from file://$HOME/poc/mirror \
      docker://registry.ocp.example.com:8443 --v2
    ```

    Use the same `oc-mirror` version for both halves of an air-gapped mirror. When it finishes, `~/poc/mirror/working-dir/cluster-resources/` holds the `ImageDigestMirrorSet` (IDMS), `ImageTagMirrorSet` (ITMS), catalog, signature, and `UpdateService` files for the cluster.

=== "Pull-through cache"

    Create one remote (proxy) Docker repository per Red Hat registry. The cache authenticates to Red Hat with the credentials from your pull secret; the nodes authenticate to the cache with their own.

    | Repository      | Remote URL                   | Upstream credentials                   | Used for                              |
    | :---            | :---                         | :---                                   | :---                                  |
    | `quay-remote`   | `https://quay.io`            | The `quay.io` entry of the pull secret | OpenShift release images              |
    | `redhat-remote` | `https://registry.redhat.io` | The `registry.redhat.io` entry         | Operator catalogs and Operator images |

    Add `registry.access.redhat.com` and `registry.connect.redhat.com` remotes too if the POC uses UBI-based workloads or certified partner Operators. Decode a pull secret entry into the user name and password for the remote:

    ```shell
    jq -r '.auths["quay.io"].auth' ~/poc/pull-secret.txt | base64 -d              # <user>:<password>
    jq -r '.auths["registry.redhat.io"].auth' ~/poc/pull-secret.txt | base64 -d
    ```

    How the nodes address each repository depends on the product:

    | Product     | Address for the `quay-remote` repository | Notes                                                                             |
    | :---        | :---                                     | :---                                                                              |
    | Artifactory | `artifactory.example.com/quay-remote`    | Repository path method, the default. No underscores in repository names           |
    | Nexus       | `nexus.example.com:8082`                 | One HTTP connector port per Docker repository, such as `8083` for `redhat-remote` |

    With Nexus connector ports, each repository is a separate `host:port`, so add one pull secret entry and one mirror per port. Newer Nexus releases also offer path-based routing, which works like the Artifactory addresses.

    Then check the cache from the installation host. The first pull of a release can take several minutes while the cache fetches it:

    ```shell
    REL=$(openshift-install version | awk '/release image/ {print $3}')
    CACHE=artifactory.example.com/quay-remote
    podman login ${CACHE%%/*}
    podman pull ${CACHE}/openshift-release-dev/ocp-release@${REL#*@}
    ```

    !!! warning "Keep image digests intact"

        Release and Operator images are pulled by digest. The cache must store and serve the upstream manifests unchanged: no re-signing, format conversion, or manifest rewriting. Turn off any "block schema 1" or vulnerability-scan quarantine rules that would stop a pull on first request.

## 2. Update install-config.yaml

Create `install-config.yaml` and `agent-config.yaml` as in [steps 1 and 2 of the Agent-based Installer](agent-based-installer.md#1-create-install-configyaml), then make these three changes.

**Pull secret.** Add an entry for the registry, and use the result as `pullSecret`. The nodes use it to log in to the registry:

```shell
REG=registry.ocp.example.com:8443          # or the cache host, such as artifactory.example.com
AUTH=$(echo -n '<user>:<password>' | base64 -w0)
jq -c --arg reg "$REG" --arg auth "$AUTH" '.auths[$reg] = {auth: $auth}' \
  ~/poc/pull-secret.txt > ~/poc/pull-secret-disconnected.json
```

**Trust bundle.** Add the registry CA as `additionalTrustBundle`, indented under the key, and set `additionalTrustBundlePolicy: Always` so cluster components that pull images themselves, such as the Operator catalogs, also trust it.

**Image sources.** Add `imageDigestSources` to redirect release image pulls to the registry:

=== "Mirror registry (oc-mirror)"

    Copy the `spec.imageDigestMirrors` entries for the release from the IDMS file in `working-dir/cluster-resources/`. They look like this:

    ```yaml
    pullSecret: '<contents of ~/poc/pull-secret-disconnected.json>'
    additionalTrustBundlePolicy: Always
    additionalTrustBundle: |
      -----BEGIN CERTIFICATE-----
      ...
      -----END CERTIFICATE-----
    imageDigestSources:
      - source: quay.io/openshift-release-dev/ocp-release
        mirrors:
          - registry.ocp.example.com:8443/openshift/release-images
      - source: quay.io/openshift-release-dev/ocp-v4.0-art-dev
        mirrors:
          - registry.ocp.example.com:8443/openshift/release
    ```

=== "Pull-through cache"

    Point each source at the matching path in the cache. This example uses Artifactory; for Nexus, use the connector address, such as `nexus.example.com:8082/openshift-release-dev/ocp-release`.

    ```yaml
    pullSecret: '<contents of ~/poc/pull-secret-disconnected.json>'
    additionalTrustBundlePolicy: Always
    additionalTrustBundle: |
      -----BEGIN CERTIFICATE-----
      ...
      -----END CERTIFICATE-----
    imageDigestSources:
      - source: quay.io/openshift-release-dev/ocp-release
        mirrors:
          - artifactory.example.com/quay-remote/openshift-release-dev/ocp-release
      - source: quay.io/openshift-release-dev/ocp-v4.0-art-dev
        mirrors:
          - artifactory.example.com/quay-remote/openshift-release-dev/ocp-v4.0-art-dev
      - source: registry.redhat.io
        mirrors:
          - artifactory.example.com/redhat-remote
    ```

    The Operator catalogs are pulled by tag, which `imageDigestSources` does not cover. Add an `ImageTagMirrorSet` as an extra manifest so the default catalogs work through the cache from the first boot:

    ```shell
    mkdir -p ~/poc/install/openshift
    cat << EOF > ~/poc/install/openshift/itms-redhat.yaml
    apiVersion: config.openshift.io/v1
    kind: ImageTagMirrorSet
    metadata:
      name: redhat-remote
    spec:
      imageTagMirrors:
        - source: registry.redhat.io
          mirrors:
            - artifactory.example.com/redhat-remote
    EOF
    ```

The installer passes the mirror rules and the trust bundle to every node and creates matching `ImageDigestMirrorSet` resources in the cluster.

!!! info "The registry is also reached through a proxy"

    If the nodes reach the registry or the cache through a proxy, add the `proxy` section from the [Agent-based Installer](agent-based-installer.md#1-create-install-configyaml) page. If they reach it directly, add the registry host to `noProxy`.

## 3. Build the ISO and install

Follow [steps 3 to 6 of the Agent-based Installer](agent-based-installer.md#3-create-the-agent-iso): create the agent ISO, boot the nodes, and monitor the install. If you created the `openshift/` directory, back it up with the other files before you create the ISO; the installer reads it and then removes it.

On each node, the agent console checks that it can pull the release image. In a disconnected install, that check proves the node reaches the registry and trusts its certificate.

## 4. Configure the cluster after the install

=== "Mirror registry (oc-mirror)"

    Apply the resources oc-mirror generated, then turn off the default catalogs, which point at `registry.redhat.io` and cannot be reached:

    ```shell
    oc apply -f ~/poc/mirror/working-dir/cluster-resources/
    oc patch OperatorHub cluster --type json \
      -p '[{"op": "add", "path": "/spec/disableAllDefaultSources", "value": true}]'

    oc get imagedigestmirrorset,imagetagmirrorset
    oc get catalogsource -n openshift-marketplace    # the mirrored catalog is READY
    oc get clustercatalog
    ```

    With `graph: true`, the apply reports an error for the `UpdateService` file until the OpenShift Update Service Operator is installed; the other files still apply. The mirrored Operators then appear in **Ecosystem** > **Software Catalog**. OpenShift Data Foundation needs the catalog source to be named `redhat-operators`: if `oc get catalogsource -n openshift-marketplace` shows another name, create a copy named `redhat-operators` with the same `spec.image`. To add Operators or a newer release later, edit `imageset-config.yaml`, run `oc mirror` again, and apply the new `cluster-resources` files.

=== "Pull-through cache"

    Nothing else is required: the default catalogs pull through the cache, and **Ecosystem** > **Software Catalog** lists every Red Hat Operator. Check the mirror rules and both kinds of catalog:

    ```shell
    oc get imagedigestmirrorset,imagetagmirrorset
    oc get catalogsource -n openshift-marketplace    # redhat-operators is READY
    oc get clustercatalog                            # SERVING True
    ```

    If an Operator pulls from a registry you have no remote for, its pod shows `ImagePullBackOff` with that registry in the event. Add a remote and an `ImageDigestMirrorSet` for it.

!!! info "Cluster updates while disconnected"

    The cluster cannot reach the Red Hat update service or release signatures. With a mirror registry, `graph: true` mirrors the update graph image and oc-mirror writes an `UpdateService` resource and the release signatures, which you use with the OpenShift Update Service Operator. Without it, update to an explicit release digest. See [Updating a cluster in a disconnected environment](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html-single/disconnected_environments/index#updating-disconnected-cluster).

## Troubleshooting

| Symptom                                                       | Check                                                                                                                                        |
| :---                                                          | :---                                                                                                                                         |
| The agent console release image check fails                   | DNS for the registry, the firewall port, and the CA in `additionalTrustBundle`. Test from the installation host with `podman pull` by digest |
| `x509: certificate signed by unknown authority`               | The CA in `additionalTrustBundle` is not the one that signed the registry certificate, or the intermediate CA is missing                     |
| `unauthorized` or `denied` on pull                            | The pull secret has no entry for the registry host, or the key does not match exactly, including the port                                    |
| `manifest unknown` for a release image                        | The registry has a different release than `openshift-install`. Mirror the version that `openshift-install version` shows                     |
| A pull-through cache times out on the first pull              | The cache cannot reach `quay.io` or `registry.redhat.io`, or its upstream credentials are wrong. Check the remote repository in the cache UI |
| The Software Catalog is empty after a mirror registry install | The default sources are disabled but the oc-mirror catalog resources were not applied. Run `oc apply` on `cluster-resources` again           |

## More information

- [Mirroring images with the oc-mirror plugin v2](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html-single/disconnected_environments/index#about-installing-oc-mirror-v2) — image set configuration, mirror-to-disk and disk-to-mirror workflows, and the generated cluster resources.
- [Mirror registry for Red Hat OpenShift](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html-single/disconnected_environments/index#installing-mirroring-creating-registry) — requirements, install flags, and limits of the included registry.
- [Understanding disconnected installation mirroring](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/installing_an_on-premise_cluster_with_the_agent-based_installer/understanding-disconnected-installation-mirroring) — how the Agent-based Installer uses mirrored images and the registry CA.
- [Configuring image registry repository mirroring](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html-single/disconnected_environments/index#images-configuration-registry-mirror_updating-disconnected-cluster) — `ImageDigestMirrorSet` and `ImageTagMirrorSet` fields and behavior.
- [Disabling the default software catalog sources](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html-single/disconnected_environments/index#olm-restricted-networks-operatorhub_olm-restricted-networks) — using only mirrored catalogs.
- [Artifactory: Docker repositories](https://docs.jfrog.com/artifactory/docs/docker-repositories) — vendor guide to creating remote Docker repositories and the repository path method.
- [Nexus: proxy repository for Docker](https://help.sonatype.com/en/proxy-repository-for-docker.html) — vendor guide to Docker proxy repositories and connector ports.
