# Identity

After the install, only the `kubeadmin` user can log in. Add an HTPasswd admin user as a break-glass account, then connect your directory with LDAP or OpenID Connect (OIDC) so users log in with their own accounts. Logging in does not grant access to projects. Grant roles to groups after the identity provider works.

## Before you start

- You are logged in with `oc` as `kubeadmin` or another user with the `cluster-admin` role.
- For LDAP: the LDAP server URL, a bind DN and password for a service account, the base DN for users and groups, and the CA certificate if the server uses a private CA.
- For OIDC: a client registered in your identity provider, its client ID and secret, the issuer URL, and the CA certificate if the issuer uses a private CA.
- The name of the directory group whose members become cluster administrators, such as `ocp-admins`.
- These values are in the **Identity provider** table of the [prerequisites worksheet](../prerequisites/prerequisites.docx).

!!! warning "Keep `kubeadmin` until an identity provider user is a cluster admin"

    Do not remove `kubeadmin` until a user from an identity provider has the `cluster-admin` role and can log in. If you lose all admin access, you must reinstall the cluster.

## 1. Add an HTPasswd admin user

HTPasswd stores users and hashed passwords in a secret on the cluster. Use it for a break-glass admin and a few test users, not for production. Install `htpasswd` from the `httpd-tools` package, then create the file and the secret:

```shell
sudo dnf install -y httpd-tools
htpasswd -c -B -b users.htpasswd admin '<admin_password>'
htpasswd -B -b users.htpasswd developer '<developer_password>'

oc create secret generic htpass-secret --from-file=htpasswd=users.htpasswd -n openshift-config
```

Save as `oauth.yaml` and apply it:

```yaml
apiVersion: config.openshift.io/v1
kind: OAuth
metadata:
  name: cluster
spec:
  identityProviders:
    - name: htpasswd
      mappingMethod: claim
      type: HTPasswd
      htpasswd:
        fileData:
          name: htpass-secret
```

```shell
oc apply -f oauth.yaml
oc adm policy add-cluster-role-to-user cluster-admin admin
```

The `oauth-openshift` pods in `openshift-authentication` restart in a few minutes. Then log in as `admin` to check it works:

```shell
oc get pods -n openshift-authentication    # wait until the new pods are Running
oc login -u admin https://api.poc.ocp.example.com:6443
```

!!! info "Add, change, or remove HTPasswd users"

    ```shell
    oc get secret htpass-secret -n openshift-config -o jsonpath='{.data.htpasswd}' | base64 -d > users.htpasswd
    htpasswd -B -b users.htpasswd <new_user> '<password>'    # add a user or change a password
    htpasswd -D users.htpasswd <old_user>                    # remove a user
    oc create secret generic htpass-secret --from-file=htpasswd=users.htpasswd \
      --dry-run=client -o yaml -n openshift-config | oc replace -f -
    ```

    After you remove a user, also delete its user and identity objects:

    ```shell
    oc delete user <old_user>
    oc delete identity htpasswd:<old_user>
    ```

## 2. Add your directory

`oc apply` replaces the whole list of identity providers. Keep the `htpasswd` entry from step 1 in `oauth.yaml`, and add your directory as a second entry under `identityProviders`. Pick the tab for your directory.

=== "LDAP"

    Create the bind password secret and, if the server uses a private CA, the CA config map:

    ```shell
    oc create secret generic ldap-secret --from-literal=bindPassword='<bind_password>' -n openshift-config
    oc create configmap ca-config-map --from-file=ca.crt=ldap-ca.crt -n openshift-config
    ```

    Add this entry to `oauth.yaml`. The example is for Active Directory:

    ```yaml
        - name: ldap
          mappingMethod: claim
          type: LDAP
          ldap:
            attributes:
              id:
                - dn
              email:
                - mail
              name:
                - cn
              preferredUsername:
                - sAMAccountName
            bindDN: "CN=svc-openshift,OU=Service Accounts,DC=example,DC=com"
            bindPassword:
              name: ldap-secret
            ca:
              name: ca-config-map
            insecure: false
            url: "ldaps://ldap.example.com:636/OU=Users,DC=example,DC=com?sAMAccountName?sub?(memberOf=CN=ocp-users,OU=Groups,DC=example,DC=com)"
    ```

    | Field                          | Value                                                                                              |
    | :---                           | :---                                                                                               |
    | `attributes.preferredUsername` | The login name: `sAMAccountName` for Active Directory, `uid` for OpenLDAP and Red Hat IdM          |
    | `bindDN` and `bindPassword`    | The service account that searches the directory                                                    |
    | `ca`                           | The config map with the LDAP CA. Leave it out if the server certificate is from a public CA        |
    | `insecure`                     | `false`. With `ldaps://`, it must be `false`                                                       |
    | `url`                          | `ldaps://<host>/<base_dn>?<username_attribute>?<scope>?<filter>`. The filter limits who can log in |

=== "OpenID Connect"

    Register a client in your identity provider with this redirect URL. The last part is the `name` of the entry below:

    ```text
    https://oauth-openshift.apps.poc.ocp.example.com/oauth2callback/oidc
    ```

    Create the client secret and, if the issuer uses a private CA, the CA config map:

    ```shell
    oc create secret generic oidc-client-secret --from-literal=clientSecret='<client_secret>' -n openshift-config
    oc create configmap oidc-ca-config-map --from-file=ca.crt=oidc-ca.crt -n openshift-config
    ```

    Add this entry to `oauth.yaml`:

    ```yaml
        - name: oidc
          mappingMethod: claim
          type: OpenID
          openID:
            clientID: <client_id>
            clientSecret:
              name: oidc-client-secret
            ca:
              name: oidc-ca-config-map
            issuer: https://keycloak.example.com/realms/<realm>
            claims:
              preferredUsername:
                - preferred_username
                - email
              name:
                - name
              email:
                - email
              groups:
                - groups
    ```

    | Field                      | Value                                                                                                     |
    | :---                       | :---                                                                                                      |
    | `issuer`                   | The issuer URL. It must support OpenID Connect discovery                                                  |
    | `ca`                       | The config map with the issuer's CA. Leave it out if the issuer certificate is from a public CA           |
    | `claims.preferredUsername` | The claims to use as the login name. The first claim with a value wins                                    |
    | `claims.groups`            | The claim with the user's groups. OpenShift creates and updates groups from it each time the user logs in |

    | Identity provider         | Issuer                                                    | Groups claim setup                                                                                              |
    | :---                      | :---                                                      | :---                                                                                                            |
    | Red Hat build of Keycloak | `https://<host>/realms/<realm>`                           | Add a **Group Membership** mapper to the client with the claim name `groups` and **Full group path** off        |
    | Microsoft Entra ID        | `https://login.microsoftonline.com/<tenant_id>/v2.0`      | Add a groups claim under **Token configuration**. Entra ID sends group IDs, not names, so bind roles to the IDs |
    | Okta                      | `https://<org>.okta.com` or a custom authorization server | Add a `groups` claim to the ID token                                                                            |

Apply the file. The `oauth-openshift` pods restart, and the login page shows a button for each identity provider:

```shell
oc apply -f oauth.yaml
oc get pods -n openshift-authentication    # wait until the new pods are Running
```

!!! info "Mapping methods"

    `mappingMethod` controls how a login maps to an OpenShift user.

    | Method   | Behavior                                                                                                                        |
    | :---     | :---                                                                                                                            |
    | `claim`  | The default. Creates a user with the login name. Fails if another provider already created that user                            |
    | `lookup` | Logs in only users you created beforehand. Use it to allowlist users                                                            |
    | `add`    | Maps the login to an existing user with the same name, or creates one. Use it when one person logs in through several providers |

## 3. Make your admin group cluster admins

Logging in does not grant any access. Get the admin group into OpenShift, then bind it to `cluster-admin`.

=== "LDAP"

    LDAP logins do not create groups. Sync them from the directory with a sync file. This example is for Active Directory; for OpenLDAP or Red Hat IdM, use the `rfc2307` schema instead.

    ```yaml
    kind: LDAPSyncConfig
    apiVersion: v1
    url: ldaps://ldap.example.com:636
    bindDN: "CN=svc-openshift,OU=Service Accounts,DC=example,DC=com"
    bindPassword:
      file: /etc/secrets/bindPassword
    ca: /etc/ldap-ca/ca.crt
    insecure: false
    augmentedActiveDirectory:
      groupsQuery:
        baseDN: "OU=Groups,DC=example,DC=com"
        scope: sub
        derefAliases: never
      groupUIDAttribute: dn
      groupNameAttributes:
        - cn
      usersQuery:
        baseDN: "OU=Users,DC=example,DC=com"
        scope: sub
        derefAliases: never
      userNameAttributes:
        - sAMAccountName
      groupMembershipAttributes:
        - memberOf
    ```

    Save it as `sync.yaml`. With `groupUIDAttribute: dn`, the sync cannot filter groups in `groupsQuery`, so list the groups to sync in `allowlist.txt`, one DN per line, such as `CN=ocp-admins,OU=Groups,DC=example,DC=com`. To run it from the installation host, change `bindPassword.file` and `ca` to local paths. Preview the sync, then run it:

    ```shell
    oc adm groups sync --sync-config=sync.yaml --whitelist=allowlist.txt             # dry run
    oc adm groups sync --sync-config=sync.yaml --whitelist=allowlist.txt --confirm
    oc get groups
    ```

    !!! info "Sync groups every 30 minutes with a cron job"

        Copy `ldap-secret` and `ca-config-map` from `openshift-config` to a new `ldap-sync` project, and store the sync file, with the paths shown above, and the allowlist in a config map:

        ```shell
        oc new-project ldap-sync
        oc create secret generic ldap-secret --from-literal=bindPassword='<bind_password>' -n ldap-sync
        oc create configmap ca-config-map --from-file=ca.crt=ldap-ca.crt -n ldap-sync
        oc create configmap ldap-group-syncer --from-file=sync.yaml=sync.yaml --from-file=allowlist.txt=allowlist.txt -n ldap-sync
        ```

        If the LDAP server uses a public CA, skip `ca-config-map`, and remove the `ca:` line from `sync.yaml` and the `ldap-ca` volume and mount from the cron job.

        Save as `ldap-sync.yaml` and apply it:

        ```yaml
        apiVersion: v1
        kind: ServiceAccount
        metadata:
          name: ldap-group-syncer
          namespace: ldap-sync
        ---
        apiVersion: rbac.authorization.k8s.io/v1
        kind: ClusterRole
        metadata:
          name: ldap-group-syncer
        rules:
          - apiGroups: ["user.openshift.io"]
            resources: ["groups"]
            verbs: ["get", "list", "create", "update"]
        ---
        apiVersion: rbac.authorization.k8s.io/v1
        kind: ClusterRoleBinding
        metadata:
          name: ldap-group-syncer
        roleRef:
          apiGroup: rbac.authorization.k8s.io
          kind: ClusterRole
          name: ldap-group-syncer
        subjects:
          - kind: ServiceAccount
            name: ldap-group-syncer
            namespace: ldap-sync
        ---
        apiVersion: batch/v1
        kind: CronJob
        metadata:
          name: ldap-group-syncer
          namespace: ldap-sync
        spec:
          schedule: "*/30 * * * *"
          concurrencyPolicy: Forbid
          jobTemplate:
            spec:
              backoffLimit: 0
              ttlSecondsAfterFinished: 1800
              template:
                spec:
                  serviceAccountName: ldap-group-syncer
                  restartPolicy: Never
                  activeDeadlineSeconds: 500
                  containers:
                    - name: ldap-group-sync
                      image: registry.redhat.io/openshift4/ose-cli:latest
                      command:
                        - /bin/bash
                        - -c
                        - oc adm groups sync --sync-config=/etc/config/sync.yaml --whitelist=/etc/config/allowlist.txt --confirm
                      volumeMounts:
                        - name: ldap-sync-volume
                          mountPath: /etc/config
                        - name: ldap-bind-password
                          mountPath: /etc/secrets
                        - name: ldap-ca
                          mountPath: /etc/ldap-ca
                  volumes:
                    - name: ldap-sync-volume
                      configMap:
                        name: ldap-group-syncer
                    - name: ldap-bind-password
                      secret:
                        secretName: ldap-secret
                    - name: ldap-ca
                      configMap:
                        name: ca-config-map
        ```

        ```shell
        oc apply -f ldap-sync.yaml
        oc create job --from=cronjob/ldap-group-syncer ldap-sync-test -n ldap-sync   # run it once now
        oc logs -n ldap-sync job/ldap-sync-test
        ```

=== "OpenID Connect"

    OpenShift creates groups from the `groups` claim when a user logs in. Log in once as a member of the admin group, then check the group exists:

    ```shell
    oc get groups
    ```

Bind the admin group to `cluster-admin`:

```shell
oc adm policy add-cluster-role-to-group cluster-admin ocp-admins
```

## 4. Verify

Log in to the web console as a member of the admin group, then log in with `oc`. For LDAP, use `oc login -u <username> https://api.poc.ocp.example.com:6443`. For OIDC, click your user name in the web console, select **Copy login command**, and run the `oc login --token` command it shows.

```shell
oc whoami
oc get identities                                       # one identity per login, prefixed with the provider name
oc get groups
oc auth can-i '*' '*' --all-namespaces                  # yes for a cluster admin
```

!!! info "Remove `kubeadmin`"

    After an identity provider user has `cluster-admin` and can log in, you can remove `kubeadmin`. This cannot be undone. Many POCs keep it until the end.

    ```shell
    oc delete secret kubeadmin -n kube-system
    ```

## Troubleshooting

| Symptom                                           | Check                                                                                                                                       |
| :---                                              | :---                                                                                                                                        |
| The login page has no button for the new provider | The `oauth-openshift` pods have not restarted, or the OAuth resource is invalid. Run `oc get co authentication` and read its message        |
| An identity provider disappeared after `oc apply` | `oc apply` replaced the list. Put every provider in `oauth.yaml` and apply it again                                                         |
| LDAP login fails                                  | Run `oc logs -n openshift-authentication deploy/oauth-openshift`. Check the bind DN, password, CA, and that the URL filter matches the user |
| LDAP login fails with a certificate error         | The `ca-config-map` is missing or does not contain the CA that signed the LDAP server certificate                                           |
| OIDC login fails with a redirect URI error        | The redirect URL registered in the identity provider does not end in the provider `name` from `oauth.yaml`                                  |
| A user gets "identity already mapped" at login    | Another provider created a user with the same name. Use `mappingMethod: add`, or delete the user and its identity                           |
| A group from LDAP or OIDC is missing              | For LDAP, run the sync and check the group filter. For OIDC, decode the ID token and check that it contains the `groups` claim              |
| A user logs in but sees no projects               | Expected. Bind a role to the user or group                                                                                                  |

## More information

- [Understanding identity provider configuration](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/authentication_and_authorization/understanding-identity-provider) — supported identity providers, mapping methods, and identity provider parameters.
- [Configuring identity providers](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/authentication_and_authorization/configuring-identity-providers) — every field of the HTPasswd, LDAP, OIDC, GitHub, and other identity providers, and the web console steps.
- [Syncing LDAP groups](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/authentication_and_authorization/ldap-syncing) — RFC 2307, Active Directory, and augmented Active Directory sync files, nested groups, pruning, and the cron job.
- [Using RBAC to define and apply permissions](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/authentication_and_authorization/using-rbac) — default cluster roles and binding roles to users and groups.
- [Removing the kubeadmin user](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/authentication_and_authorization/removing-kubeadmin) — when and how to remove `kubeadmin`.
