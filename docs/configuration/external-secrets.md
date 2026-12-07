# External Secrets

The External Secrets Operator for Red Hat OpenShift reads secrets from an external secret store, such as HashiCorp Vault or AWS Secrets Manager, and keeps them in sync as Kubernetes secrets. Applications use the Kubernetes secret and never talk to the secret store themselves.

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- If the POC uses the cert-manager Operator, install it first, as on the [Certificate management](cert-manager.md) page. If you install it after this Operator, restart the `external-secrets-operator` pod.
- The community External Secrets Operator is not installed. Run only one External Secrets Operator in a cluster; uninstall the community Operator first.
- You have the secret store URL, a credential that can read secrets, and a test secret to sync, such as `poc/demo` with a `password` key in Vault.
- The firewall lets the worker nodes reach the secret store, such as TCP 8200 or 443 to Vault.
- The CA certificate of the secret store, if it uses a private CA.
- These values are in the **Secret store** table of the [prerequisites worksheet](../prerequisites/prerequisites.docx).

## 1. Install the Operator

In the web console:

1. Go to **Ecosystem** > **Software Catalog**.
2. Type `External Secrets Operator` in the search box and click **External Secrets Operator for Red Hat OpenShift**. Do not use the community tile.
3. Click **Install**.
4. Set the options below and click **Install**.

| Field                    | Value                                                            |
| :---                     | :---                                                             |
| Update channel           | `stable-v1`                                                      |
| Installed Namespace      | **Operator recommended Namespace** (`external-secrets-operator`) |
| Update approval strategy | **Automatic**                                                    |

## 2. Create the ExternalSecretsConfig instance

The Operator does not deploy the external secrets controller until you create an `ExternalSecretsConfig` named `cluster`. The controller has built-in network policies that block all outbound traffic, so the instance must also allow egress to the secret store.

1. Go to **Ecosystem** > **Installed Operators** and click **External Secrets Operator for Red Hat OpenShift**.
2. Click the **ExternalSecretsConfig** tab, then **Create ExternalSecretsConfig**.
3. Switch to **YAML view**, replace the contents with the YAML below, and click **Create**.

```yaml
apiVersion: operator.openshift.io/v1alpha1
kind: ExternalSecretsConfig
metadata:
  name: cluster
spec:
  controllerConfig:
    networkPolicies:
      - name: allow-external-secrets-egress
        componentName: ExternalSecretsCoreController
        egress:
          - {}
```

The `egress: [{}]` rule allows the controller to reach any address. To allow only the secret store port, see the box below.

Wait until the controller, webhook, and certificate controller pods are running:

```shell
oc get pods -n external-secrets     # external-secrets, -webhook, and -cert-controller Running
oc get externalsecretsconfig cluster -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'   # Ready=True, Degraded=False
```

!!! info "Allow egress only to the secret store port"

    Replace the `egress` rule with the ports the secret store uses:

    ```shell
    oc patch externalsecretsconfig cluster --type merge -p '
    spec:
      controllerConfig:
        networkPolicies:
          - name: allow-external-secrets-egress
            componentName: ExternalSecretsCoreController
            egress:
              - ports:
                  - port: 8200
                    protocol: TCP
                  - port: 443
                    protocol: TCP
    '
    ```

!!! info "The secret store uses a private CA"

    Create a config map with the PEM-encoded CA certificates in the `external-secrets` namespace, then point the instance at it. The config map must contain only CA certificates, not leaf certificates or keys.

    ```shell
    oc create configmap user-ca-bundle --from-file=ca-bundle.crt=vault-ca.pem -n external-secrets
    oc patch externalsecretsconfig cluster --type merge \
      -p '{"spec": {"controllerConfig": {"trustedCABundle": {"name": "user-ca-bundle", "key": "ca-bundle.crt"}}}}'
    ```

!!! info "The cluster uses a proxy"

    The Operator gets the cluster-wide proxy settings automatically, but the controller does not. Set the proxy on the instance; the Operator also creates a network policy that allows egress to the proxy:

    ```shell
    oc patch externalsecretsconfig cluster --type merge -p '
    spec:
      appConfig:
        proxy:
          httpProxy: http://proxy.example.com:3128
          httpsProxy: http://proxy.example.com:3128
          noProxy: .ocp.example.com,10.1.0.0/24,.cluster.local,.svc
    '
    ```

## 3. Create a secret store

A `SecretStore` tells the controller how to reach and authenticate to the secret store. It works only in its own project; use a `ClusterSecretStore` to share one connection across projects. This example uses a project named `poc-apps`:

```shell
oc new-project poc-apps 2>/dev/null || oc project poc-apps
```

Pick the tab for your secret store, create the credential secret, then save the `SecretStore` as `secretstore.yaml` and create it.

=== "HashiCorp Vault"

    This example uses a Vault token and a KV version 2 secrets engine mounted at `secret`. For anything beyond a POC, use Vault's Kubernetes authentication instead of a long-lived token.

    ```shell
    oc create secret generic vault-token --from-literal=token='<vault_token>' -n poc-apps
    ```

    ```yaml
    apiVersion: external-secrets.io/v1
    kind: SecretStore
    metadata:
      name: vault
      namespace: poc-apps
    spec:
      provider:
        vault:
          server: https://vault.example.com:8200
          path: secret
          version: v2
          auth:
            tokenSecretRef:
              name: vault-token
              key: token
    ```

    | Field     | Value                                                        |
    | :---      | :---                                                         |
    | `server`  | The Vault URL, including the port                            |
    | `path`    | The mount path of the KV secrets engine, such as `secret`    |
    | `version` | `v2` for KV version 2, `v1` for KV version 1                 |
    | `auth`    | The credential secret. The token needs read access to `path` |

=== "AWS Secrets Manager"

    This example uses an IAM user's access key with read access to Secrets Manager.

    ```shell
    oc create secret generic aws-credentials -n poc-apps \
      --from-literal=access-key='<access_key_id>' \
      --from-literal=secret-access-key='<secret_access_key>'
    ```

    ```yaml
    apiVersion: external-secrets.io/v1
    kind: SecretStore
    metadata:
      name: aws
      namespace: poc-apps
    spec:
      provider:
        aws:
          service: SecretsManager
          region: us-east-1
          auth:
            secretRef:
              accessKeyIDSecretRef:
                name: aws-credentials
                key: access-key
              secretAccessKeySecretRef:
                name: aws-credentials
                key: secret-access-key
    ```

```shell
oc apply -f secretstore.yaml
oc get secretstore -n poc-apps      # STATUS Valid, READY True
```

## 4. Create an external secret

An `ExternalSecret` names the remote secret to read and the Kubernetes secret to create from it. Save as `externalsecret.yaml` and create it:

```yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: demo
  namespace: poc-apps
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: vault
    kind: SecretStore
  target:
    name: demo-secret
    creationPolicy: Owner
  data:
    - secretKey: password
      remoteRef:
        key: poc/demo
        property: password
```

```shell
oc apply -f externalsecret.yaml
```

| Field                   | Value                                                                               |
| :---                    | :---                                                                                |
| `refreshInterval`       | How often the controller reads the remote secret and updates the Kubernetes secret  |
| `secretStoreRef`        | The `SecretStore` or `ClusterSecretStore` to use                                    |
| `target.name`           | The Kubernetes secret to create                                                     |
| `target.creationPolicy` | `Owner` deletes the Kubernetes secret when you delete the `ExternalSecret`          |
| `data[].secretKey`      | The key in the Kubernetes secret                                                    |
| `data[].remoteRef`      | The remote secret: `key` is its path or name, and `property` is the field inside it |

## 5. Verify

```shell
oc get externalsecret demo -n poc-apps     # STATUS SecretSynced, READY True
oc get secret demo-secret -n poc-apps -o jsonpath='{.data.password}' | base64 -d; echo
```

Change the value in the secret store, then force a refresh instead of waiting for `refreshInterval`, and check the Kubernetes secret again:

```shell
oc annotate externalsecret demo -n poc-apps force-sync=$(date +%s) --overwrite
```

## Troubleshooting

| Symptom                                                    | Check                                                                                                                    |
| :---                                                       | :---                                                                                                                     |
| No pods in the `external-secrets` namespace                | The `ExternalSecretsConfig` named `cluster` does not exist. Create it from the Operator page                             |
| The `ExternalSecretsConfig` is `Degraded`                  | Run `oc get externalsecretsconfig cluster -o yaml` and read the conditions. A missing CA config map also causes this     |
| The `SecretStore` is not `Valid`, with a timeout           | The egress network policy is missing or too narrow, or the firewall blocks the secret store. Check the `networkPolicies` |
| The `SecretStore` is not `Valid`, with a certificate error | The secret store uses a private CA. Add the CA bundle to the instance                                                    |
| The `SecretStore` is not `Valid`, with a permission error  | The credential is wrong or cannot read the path. Check the credential secret and the Vault policy or IAM permissions     |
| The `ExternalSecret` shows `SecretSyncedError`             | Run `oc describe externalsecret demo -n poc-apps`. Check the `remoteRef` key and property                                |
| Controller errors                                          | Run `oc logs -n external-secrets deploy/external-secrets`                                                                |

## More information

- [External Secrets Operator for Red Hat OpenShift](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/security_and_compliance/external-secrets-operator-for-red-hat-openshift) — supported secret stores, installing the Operator and the instance, network policies, proxy, private CAs, monitoring, and the `ExternalSecretsConfig` API.
- [External Secrets Management Console Plug-in](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/security_and_compliance/external-secrets-management-console-plug-in) — a Technology Preview web console view of secret stores and external secrets.
