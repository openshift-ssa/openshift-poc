# Certificate management

The cert-manager Operator for Red Hat OpenShift issues and renews TLS certificates in the cluster. This page installs it, creates a certificate authority (CA) issuer, and uses it to replace the self-signed certificates on the web console, routes, and the API, so browsers and `oc` trust the cluster without warnings.

| Host name                                            | Certificate after this page                      |
| :---                                                 | :---                                             |
| `*.apps.poc.ocp.example.com`                         | cert-manager default ingress certificate         |
| `console-openshift-console.apps.poc.ocp.example.com` | cert-manager certificate on the console route    |
| `api.poc.ocp.example.com`                            | cert-manager named certificate on the API server |
| `api-int.poc.ocp.example.com`                        | Cluster CA. Do not change it                     |

## Before you start

- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- Choose the CA: a self-signed root that cert-manager creates for the POC, or an intermediate CA certificate, its unencrypted private key, and the root that signed it from your corporate PKI. Workstations already trust a corporate root; a self-signed root must be imported on each one.
- Record the choice in the **Certificates** table of the [prerequisites worksheet](../prerequisites/prerequisites.docx).

!!! warning "Schedule this outside a demo"

    Adding the CA to the cluster trust bundle rolls out to every node through the machine config pools. Adding the API server certificate rolls out new API server pods. Both take several minutes.

!!! warning "Leave `api-int` on the cluster CA"

    Nodes use `api-int.poc.ocp.example.com` to reach the API. A named certificate for it leaves the cluster degraded. This page adds a certificate only for `api.poc.ocp.example.com`.

## 1. Install the Operator

In the web console:

1. Go to **Ecosystem** > **Software Catalog**.
2. Type `cert-manager Operator for Red Hat OpenShift` in the filter box and click the tile.
3. Click **Install**.
4. Set the options below and click **Install**.

| Field                    | Value                                          |
| :---                     | :---                                           |
| Update channel           | `stable-v1`                                    |
| Installation mode        | **All namespaces on the cluster**              |
| Installed Namespace      | `cert-manager-operator` (Operator recommended) |
| Update approval strategy | **Automatic**                                  |

The Operator starts cert-manager in the `cert-manager` namespace. Wait until all three pods are running before you create issuers:

```shell
oc get pods -n cert-manager    # cert-manager, cert-manager-cainjector, and cert-manager-webhook Running
```

## 2. Create the CA issuer

The rest of this page uses a `ClusterIssuer` named `cluster-ca`. Its CA secret must be in the `cert-manager` namespace. Work in one directory, because later steps use `ca.crt`:

```shell
mkdir -p ~/poc/cert-manager && cd ~/poc/cert-manager
```

=== "Self-signed root CA"

    cert-manager creates a 10-year root CA and an issuer that signs with it. Save as `cluster-ca.yaml`:

    ```yaml
    apiVersion: cert-manager.io/v1
    kind: ClusterIssuer
    metadata:
      name: selfsigned
    spec:
      selfSigned: {}
    ---
    apiVersion: cert-manager.io/v1
    kind: Certificate
    metadata:
      name: cluster-ca
      namespace: cert-manager
    spec:
      isCA: true
      commonName: poc-cluster-ca
      secretName: cluster-ca
      duration: 87600h        # 10 years
      rotationPolicy: Never   # keep the same key if the CA is renewed
      privateKey:
        algorithm: RSA
        size: 2048
      issuerRef:
        name: selfsigned
        kind: ClusterIssuer
    ---
    apiVersion: cert-manager.io/v1
    kind: ClusterIssuer
    metadata:
      name: cluster-ca
    spec:
      ca:
        secretName: cluster-ca
    ```

    ```shell
    oc apply -f cluster-ca.yaml
    oc wait --for=condition=Ready clusterissuer/cluster-ca --timeout=180s
    oc extract secret/cluster-ca -n cert-manager --keys=ca.crt --to=- > ca.crt
    ```

=== "Corporate intermediate CA"

    The intermediate key goes into the cluster; keep the corporate root key offline. Decrypt the key first if it is encrypted, build the chain with the intermediate first, and check that the key matches the certificate (both lines must be the same):

    ```shell
    openssl rsa -in intermediate-encrypted.key -out intermediate.key   # only if the key is encrypted
    cat intermediate.crt root.crt > intermediate-chain.crt
    openssl x509 -in intermediate.crt -noout -modulus | openssl md5
    openssl rsa -in intermediate.key -noout -modulus | openssl md5
    ```

    Store the chain and key, create the issuer, and keep the root as `ca.crt`:

    ```shell
    oc create secret tls cluster-ca --cert=intermediate-chain.crt --key=intermediate.key -n cert-manager
    oc apply -f - <<'EOF'
    apiVersion: cert-manager.io/v1
    kind: ClusterIssuer
    metadata:
      name: cluster-ca
    spec:
      ca:
        secretName: cluster-ca
    EOF
    oc wait --for=condition=Ready clusterissuer/cluster-ca --timeout=180s
    cp root.crt ca.crt
    ```

## 3. Trust the CA in the cluster

Cluster components, such as the authentication Operator, connect to the console and OAuth routes and must trust the new ingress certificate. Add the root CA to the cluster-wide trust bundle. Check whether the cluster already has one:

```shell
oc get proxy cluster -o jsonpath='{.spec.trustedCA.name}{"\n"}'
```

If the output is empty, create the config map and point the proxy at it. The key must be `ca-bundle.crt`:

```shell
oc create configmap cluster-ca --from-file=ca-bundle.crt=ca.crt -n openshift-config
oc patch proxy/cluster --type=merge -p '{"spec":{"trustedCA":{"name":"cluster-ca"}}}'
```

!!! info "The cluster already has a trusted CA config map"

    Append `ca.crt` to the existing bundle instead:

    ```shell
    CM=$(oc get proxy cluster -o jsonpath='{.spec.trustedCA.name}')
    oc extract configmap/${CM} -n openshift-config --keys=ca-bundle.crt --to=- > ca-bundle.crt
    echo >> ca-bundle.crt && cat ca.crt >> ca-bundle.crt
    oc create configmap ${CM} --from-file=ca-bundle.crt=ca-bundle.crt -n openshift-config \
      --dry-run=client -o yaml | oc replace -f -
    ```

The machine config pools push the bundle to every node without a reboot, but restart the kubelet and CRI-O, so each node is briefly `NotReady`. Wait until every pool shows `UPDATED` `True` and every node is `Ready`:

```shell
oc get mcp -w
oc get nodes
```

## 4. Replace the default ingress certificate

The default ingress certificate covers every route that does not have its own certificate, except the web console. Create the certificate in `openshift-ingress`, then point the default Ingress Controller at its secret:

```shell
oc apply -f - <<'EOF'
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: ingress-cert
  namespace: openshift-ingress
spec:
  secretName: ingress-cert
  dnsNames:
    - apps.poc.ocp.example.com
    - "*.apps.poc.ocp.example.com"
  duration: 8760h      # 1 year
  renewBefore: 360h    # 15 days
  privateKey:
    algorithm: RSA
    size: 2048
  issuerRef:
    name: cluster-ca
    kind: ClusterIssuer
EOF
oc wait --for=condition=Ready certificate/ingress-cert -n openshift-ingress --timeout=180s

oc patch ingresscontroller default -n openshift-ingress-operator --type=merge \
  -p '{"spec":{"defaultCertificate":{"name":"ingress-cert"}}}'
oc rollout status deployment/router-default -n openshift-ingress
```

The web console route keeps its own self-signed certificate, so the ingress certificate does not cover it. Issue a certificate for the console host in `openshift-config`, and set it on the console route:

```shell
oc apply -f - <<'EOF'
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: console-cert
  namespace: openshift-config
spec:
  secretName: console-cert
  dnsNames:
    - console-openshift-console.apps.poc.ocp.example.com
  duration: 8760h
  renewBefore: 360h
  privateKey:
    algorithm: RSA
    size: 2048
  issuerRef:
    name: cluster-ca
    kind: ClusterIssuer
EOF
oc wait --for=condition=Ready certificate/console-cert -n openshift-config --timeout=180s

oc patch ingress.config.openshift.io cluster --type=merge -p '
spec:
  componentRoutes:
    - name: console
      namespace: openshift-console
      hostname: console-openshift-console.apps.poc.ocp.example.com
      servingCertKeyPairSecret:
        name: console-cert
'
```

## 5. Replace the API server certificate

The API server reads named certificates only from `openshift-config`. Create the certificate:

```shell
oc apply -f - <<'EOF'
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: api-cert
  namespace: openshift-config
spec:
  secretName: api-cert
  dnsNames:
    - api.poc.ocp.example.com
  duration: 8760h
  renewBefore: 360h
  privateKey:
    algorithm: RSA
    size: 2048
  issuerRef:
    name: cluster-ca
    kind: ClusterIssuer
EOF
oc wait --for=condition=Ready certificate/api-cert -n openshift-config --timeout=180s
```

The installer's `kubeconfig` trusts only the cluster CA, so `oc` fails once the API presents the new certificate. Before you patch the API server, make your `kubeconfig` trust both CAs, and check that `oc` still works:

```shell
export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/config}
cp ${KUBECONFIG} ${KUBECONFIG}.bak
CLUSTER=$(oc config view --minify -o jsonpath='{.clusters[0].name}')
oc config view --raw --minify -o jsonpath='{.clusters[0].cluster.certificate-authority-data}' | base64 -d > cluster-ca.crt
cat cluster-ca.crt ca.crt > api-trust-bundle.crt
oc config set-cluster ${CLUSTER} --certificate-authority=api-trust-bundle.crt --embed-certs=true
oc whoami
```

If `oc whoami` fails, restore `${KUBECONFIG}.bak` and stop. Otherwise, add the named certificate. The name is the host name only, without `:6443`:

```shell
oc patch apiserver cluster --type=merge -p '
spec:
  servingCerts:
    namedCertificates:
      - names:
          - api.poc.ocp.example.com
        servingCertificate:
          name: api-cert
'
oc get clusteroperator kube-apiserver -w    # wait until PROGRESSING is False and AVAILABLE is True
oc whoami
```

Other workstations log in with `oc login https://api.poc.ocp.example.com:6443 --certificate-authority=ca.crt`, or without the flag if the root is already in their trust store.

## 6. Verify

```shell
oc get certificate -A                           # ingress-cert, console-cert, and api-cert READY True, and cluster-ca for a self-signed root
for host in console-openshift-console.apps.poc.ocp.example.com:443 api.poc.ocp.example.com:6443; do
  echo | openssl s_client -connect ${host} -servername ${host%:*} -CAfile ca.crt 2>&1 | grep -E 'issuer=|Verify return code'
done                                            # issuer is your CA, Verify return code: 0 (ok)
```

For a self-signed root, import `ca.crt` into the browser or operating system trust store on each workstation, then open the web console. It loads without a certificate warning.

cert-manager renews each certificate 15 days before it expires and updates the same secret. The router and the API server load the new certificate without a restart or a rollout.

!!! info "Go back to the cluster-managed certificates"

    ```shell
    oc patch ingresscontroller default -n openshift-ingress-operator --type=json \
      -p '[{"op":"remove","path":"/spec/defaultCertificate"}]'
    oc patch ingress.config.openshift.io cluster --type=json -p '[{"op":"remove","path":"/spec/componentRoutes"}]'
    oc patch apiserver cluster --type=json -p '[{"op":"remove","path":"/spec/servingCerts/namedCertificates"}]'
    oc get clusteroperator kube-apiserver -w
    ```

    Your `kubeconfig` still trusts the cluster CA, so `oc` keeps working. Leave the trusted CA config map in place.

## 7. Secure application routes

A route can reference a certificate secret that cert-manager keeps renewed. This example issues a certificate for `shop.apps.poc.ocp.example.com` in the `poc-apps` project and uses it on an edge route for a `shop` service. Replace `shop` with an existing service, or deploy the sample web server shown first:

```shell
oc new-project poc-apps 2>/dev/null || oc project poc-apps
oc new-app --name shop registry.access.redhat.com/ubi10/httpd-24 -n poc-apps

oc apply -f - <<'EOF'
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: shop-tls
  namespace: poc-apps
spec:
  secretName: shop-tls
  dnsNames:
    - shop.apps.poc.ocp.example.com
  usages:
    - server auth
  issuerRef:
    name: cluster-ca
    kind: ClusterIssuer
EOF
oc wait --for=condition=Ready certificate/shop-tls -n poc-apps --timeout=180s

# Let the router read the secret
oc create role secret-reader --verb=get,list,watch --resource=secrets --resource-name=shop-tls -n poc-apps
oc create rolebinding secret-reader-binding --role=secret-reader --serviceaccount=openshift-ingress:router -n poc-apps

oc create route edge shop --service=shop --port=8080-tcp --hostname=shop.apps.poc.ocp.example.com -n poc-apps
oc patch route shop -n poc-apps --type=merge -p '{"spec":{"tls":{"externalCertificate":{"name":"shop-tls"}}}}'
curl -IsS --cacert ca.crt https://shop.apps.poc.ocp.example.com    # an HTTP response (403 from the httpd test page), with no certificate error
```

!!! info "Mount a certificate in a pod"

    For an application that serves TLS itself, issue a certificate for its service name and mount the secret. The secret has `tls.crt`, `tls.key`, and `ca.crt`, and cert-manager updates it in place on renewal.

    ```yaml
    apiVersion: cert-manager.io/v1
    kind: Certificate
    metadata:
      name: shop-api-tls
      namespace: poc-apps
    spec:
      secretName: shop-api-tls
      dnsNames:
        - shop-api.poc-apps.svc
        - shop-api.poc-apps.svc.cluster.local
      issuerRef:
        name: cluster-ca
        kind: ClusterIssuer
    ```

    In the deployment, mount the secret as a volume, such as at `/etc/tls/private`, and point the application at the files.

## Troubleshooting

| Symptom                                                         | Check                                                                                                                                                                    |
| :---                                                            | :---                                                                                                                                                                     |
| `clusterissuer/cluster-ca` is not `Ready`                       | The `cluster-ca` secret is missing or not in `cert-manager`. Run `oc describe clusterissuer cluster-ca`                                                                  |
| A certificate is not `Ready`                                    | Run `oc describe certificate <name> -n <namespace>` and read the events                                                                                                  |
| `oc` fails with `x509: certificate signed by unknown authority` | Your `kubeconfig` does not trust `ca.crt`. Repeat the trust bundle commands in step 5, or restore the backup                                                             |
| `openssl` reports `unable to get local issuer certificate`      | The chain is incomplete. For a corporate CA, the `cluster-ca` secret must hold the intermediate followed by the root. Delete the leaf secret so cert-manager reissues it |
| The `authentication` cluster Operator is degraded after step 4  | The cluster does not trust the CA. Check step 3 and `oc get proxy cluster -o yaml`                                                                                       |
| A route with `externalCertificate` is rejected                  | The router cannot read the secret. Check the role and role binding, and that the secret is in the same project as the route                                              |

## More information

- [cert-manager Operator for Red Hat OpenShift](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/security_and_compliance/cert-manager-operator-for-red-hat-openshift) — issuer types, ACME issuers, certificates for the API server, ingress, and routes, trust-manager, and monitoring.
- [Replacing the default ingress certificate](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/security_and_compliance/configuring-certificates#replacing-default-ingress) — certificate requirements, the trusted CA config map, and renewal.
- [Adding an API server named certificate](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/security_and_compliance/configuring-certificates#customize-certificates-api-add-named_api-server-certificates) — certificate chain order and why `api-int` must stay on the cluster CA.
