# Registry

On bare metal, the Image Registry Operator starts with `managementState: Removed` because the platform has no shared object storage. The internal registry stays off, and builds and image pushes to the cluster fail, until you give it storage and set it to `Managed`. Do this right after you create the storage classes on the [Storage](storage.md) page.

## Before you start

- You are logged in with `oc` as a user with the `cluster-admin` role.
- A storage class for the registry exists. See [Storage](storage.md). With OpenShift Data Foundation (ODF), you have `ocs-storagecluster-cephfs` for shared storage and the Multicloud Object Gateway for object storage.
- You have at least 100 GiB of capacity for the registry. See the [Storage prerequisites](../prerequisites/storage.md).

Pick the storage type for the registry:

| Storage                   | Replicas | High availability | Use when                                                                                                       |
| :---                      | ---:     | :---:             | :---                                                                                                           |
| Object storage (ODF S3)   | 2        | Yes               | You have ODF. Red Hat recommends object storage over a PVC when it's available                                 |
| Shared file storage (RWX) | 2        | Yes               | You have an RWX file storage class, such as ODF CephFS                                                         |
| Block storage (RWO)       | 1        | No                | You have only RWO storage, such as a vendor block storage class. Supported, but not recommended for production |

## 1. Check the registry state

```shell
oc get configs.imageregistry.operator.openshift.io cluster -o jsonpath='{.spec.managementState}{"\n"}'   # Removed
oc get pod -n openshift-image-registry -l docker-registry=default                                          # No resources found
```

If a registry pod is already running, the registry already has storage and you can skip to [Verify](#3-verify).

## 2. Configure storage and enable the registry

Each option ends with a patch that sets `managementState` to `Managed`, which starts the registry.

=== "Object storage (ODF S3)"

    Store images in a bucket on the ODF Multicloud Object Gateway (NooBaa). This needs `jq` on your workstation.

    Create the bucket claim:

    ```shell
    cat <<EOF | oc apply -f -
    apiVersion: objectbucket.io/v1alpha1
    kind: ObjectBucketClaim
    metadata:
      name: noobaatest
      namespace: openshift-storage
    spec:
      storageClassName: openshift-storage.noobaa.io
      generateBucketName: noobaatest
    EOF
    ```

    Get the bucket name and credentials, and store the credentials in a secret for the registry:

    ```shell
    bucket_name=$(oc get obc -n openshift-storage noobaatest -o jsonpath='{.spec.bucketName}')
    AWS_ACCESS_KEY_ID=$(oc get secret -n openshift-storage noobaatest -o yaml | grep -w "AWS_ACCESS_KEY_ID:" | head -n1 | awk '{print $2}' | base64 --decode)
    AWS_SECRET_ACCESS_KEY=$(oc get secret -n openshift-storage noobaatest -o yaml | grep -w "AWS_SECRET_ACCESS_KEY:" | head -n1 | awk '{print $2}' | base64 --decode)

    oc create secret generic image-registry-private-configuration-user \
      --from-literal=REGISTRY_STORAGE_S3_ACCESSKEY=${AWS_ACCESS_KEY_ID} \
      --from-literal=REGISTRY_STORAGE_S3_SECRETKEY=${AWS_SECRET_ACCESS_KEY} \
      --namespace openshift-image-registry
    ```

    Trust the ingress certificate that the S3 route uses, then point the registry at the bucket:

    ```shell
    route_host=$(oc get route s3 -n openshift-storage -o=jsonpath='{.spec.host}')

    oc extract secret/$(oc get ingresscontroller -n openshift-ingress-operator default -o json | jq '.spec.defaultCertificate.name // "router-certs-default"' -r) -n openshift-ingress --confirm
    oc create configmap image-registry-s3-bundle --from-file=ca-bundle.crt=./tls.crt -n openshift-config

    oc patch configs.imageregistry.operator.openshift.io cluster --type merge -p '{"spec":{"managementState":"Managed","replicas":2,"storage":{"managementState":"Unmanaged","s3":{"bucket":'\"${bucket_name}\"',"region":"us-east-1","regionEndpoint":'\"https://${route_host}\"',"virtualHostedStyle":false,"encrypt":false,"trustedCA":{"name":"image-registry-s3-bundle"}}}}}'
    ```

=== "Shared file storage (RWX)"

    A ReadWriteMany PVC lets two registry pods share the same volume.

    ```shell
    cat <<EOF | oc apply -f -
    apiVersion: v1
    kind: PersistentVolumeClaim
    metadata:
      name: registry-storage-pvc
      namespace: openshift-image-registry
    spec:
      accessModes:
        - ReadWriteMany
      resources:
        requests:
          storage: 100Gi
      storageClassName: ocs-storagecluster-cephfs
    EOF

    oc patch configs.imageregistry.operator.openshift.io cluster --type merge -p '{"spec":{"managementState":"Managed","replicas":2,"storage":{"managementState":"Unmanaged","pvc":{"claim":"registry-storage-pvc"}}}}'
    ```

=== "Block storage (RWO)"

    A ReadWriteOnce volume can be mounted by one node at a time, so the registry runs one replica and uses the `Recreate` rollout strategy: the old pod stops before the new one starts. The registry is unavailable during updates.

    ```shell
    cat <<EOF | oc apply -f -
    apiVersion: v1
    kind: PersistentVolumeClaim
    metadata:
      name: image-registry-storage
      namespace: openshift-image-registry
    spec:
      accessModes:
        - ReadWriteOnce
      volumeMode: Filesystem
      resources:
        requests:
          storage: 100Gi
      storageClassName: <rwo_storage_class>
    EOF

    oc patch configs.imageregistry.operator.openshift.io cluster --type merge -p '{"spec":{"managementState":"Managed","rolloutStrategy":"Recreate","replicas":1,"storage":{"managementState":"Unmanaged","pvc":{"claim":"image-registry-storage"}}}}'
    ```

| Field                          | Value                                                                        |
| :---                           | :---                                                                         |
| `spec.managementState`         | `Managed` to run the registry. `Removed` turns it off                        |
| `spec.replicas`                | `2` with object or RWX storage. `1` with RWO storage                         |
| `spec.rolloutStrategy`         | `RollingUpdate` by default. `Recreate` is required with RWO storage          |
| `spec.storage.pvc.claim`       | The PVC name in `openshift-image-registry`                                   |
| `spec.storage.managementState` | `Unmanaged` so the Operator does not change storage you provide              |
| PVC `storage`                  | `100Gi` or more                                                              |
| PVC `volumeMode`               | `Filesystem`. The registry cannot use a raw block PVC, even on block storage |

!!! info "Let the Operator create the PVC"

    If you set `spec.storage.pvc.claim` to an empty string, the Operator creates a PVC named `image-registry-storage` itself. Creating the PVC yourself, as above, lets you choose the storage class, access mode, and size.

    ```shell
    oc patch configs.imageregistry.operator.openshift.io cluster --type merge -p '{"spec":{"managementState":"Managed","storage":{"pvc":{"claim":""}}}}'
    ```

## 3. Verify

```shell
oc get co image-registry                                             # AVAILABLE True, DEGRADED False
oc get pod -n openshift-image-registry -l docker-registry=default    # 2 pods Running, or 1 with RWO
oc get pvc -n openshift-image-registry                               # Bound (not used with object storage)
```

## 4. Expose the registry (optional)

The registry is reachable only from inside the cluster by default. To push images from your workstation, turn on the default route. It uses re-encrypt TLS.

{% raw %}
```shell
oc patch configs.imageregistry.operator.openshift.io cluster --type merge -p '{"spec":{"defaultRoute":true}}'
HOST=$(oc get route default-route -n openshift-image-registry --template='{{ .spec.host }}')
echo $HOST    # default-route-openshift-image-registry.apps.poc.ocp.example.com
```
{% endraw %}

Log in with a user that has a token, such as `kubeadmin` or the `admin` user from [Identity](identity.md):

```shell
podman login -u $(oc whoami) -p $(oc whoami -t) --tls-verify=false $HOST
```

Use `--tls-verify=false` only while the cluster uses its self-signed ingress certificate. To trust it instead, extract the certificate with the `oc extract` command from the object storage tab, copy `tls.crt` to `/etc/pki/ca-trust/source/anchors/`, run `sudo update-ca-trust`, and log in without the flag.

## Troubleshooting

| Symptom                                                                              | Check                                                                                                                        |
| :---                                                                                 | :---                                                                                                                         |
| `oc patch` returns `configs.imageregistry.operator.openshift.io "cluster" not found` | The Operator has not initialized yet. Wait a few minutes and run the command again                                           |
| The PVC stays `Pending`                                                              | Run `oc describe pvc -n openshift-image-registry`. The storage class name is wrong or does not support the access mode       |
| A registry pod stays `Pending` or `ContainerCreating` with RWO                       | Two replicas cannot share an RWO volume. Set `replicas` to `1` and `rolloutStrategy` to `Recreate`                           |
| `oc get co image-registry` shows `Available` `False`                                 | Read the `MESSAGE` column and run `oc get configs.imageregistry.operator.openshift.io cluster -o yaml` to see the conditions |
| `oc whoami -t` fails                                                                 | You are logged in with the installer kubeconfig, which has no token. Log in with `oc login -u kubeadmin`                     |
| `podman login` fails with an `x509` certificate error                                | Trust the ingress certificate, or add `--tls-verify=false`                                                                   |

## More information

- [Configuring the registry for bare metal](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/registry/setting-up-and-configuring-the-registry#configuring-registry-storage-baremetal) — management state, the 100 GiB minimum, RWO and RWX rules, and the ODF CephFS, Ceph RGW, and Multicloud Object Gateway procedures.
- [Image Registry Operator in OpenShift Container Platform](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/registry/configuring-registry-operator) — every field in the registry configuration, including storage, replicas, routes, and rollout strategy.
- [Accessing the registry](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/registry/accessing-the-registry) — logging in from inside the cluster, pushing and pulling images, and registry permissions.
- [Exposing the registry](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/registry/securing-exposing-registry) — the default route, custom routes with your own certificate, and trusting the ingress certificate.
