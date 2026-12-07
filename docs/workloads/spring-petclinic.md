# Deploy Spring PetClinic

Build the Spring PetClinic sample application from source with Source-to-Image (S2I), run it with a PostgreSQL database on persistent storage, and publish it through a route. It shows a typical Java web application on OpenShift: a build from a Git repository, a database with a persistent volume, and secrets for credentials. It takes about 20 minutes, most of it the first build.

## Before you start

- You are logged in with `oc` as a user who can create projects.
- The internal registry has persistent storage, as on the [Registry](../configuration/registry.md) page. The build pushes the application image there.
- A default storage class exists, as on the [Storage](../configuration/storage.md) page.
- The worker nodes can reach `github.com` and Maven Central (`repo.maven.apache.org`) for the build, and `registry.access.redhat.com` and `registry.redhat.io` for the images. These are in addition to the hosts on the [Networking](../prerequisites/networking.md#requests-for-other-teams) prerequisites page.

## 1. Create a project and the database secret

The secret holds the database connection details. The database and the application both read it, so you never type or see the password, and it is not in any manifest:

```shell
oc new-project poc-petclinic

oc create secret generic petclinic-db -n poc-petclinic \
  --from-literal=POSTGRES_URL=jdbc:postgresql://petclinic-db:5432/petclinic \
  --from-literal=POSTGRES_USER=petclinic \
  --from-literal=POSTGRES_PASS="$(openssl rand -base64 18)"
```

## 2. Deploy PostgreSQL

The Red Hat PostgreSQL image runs as a random non-root user and stores its data on a persistent volume claim (PVC). The `Recreate` strategy stops the old pod before the new one starts, because only one pod can mount the volume:

```shell
oc apply -n poc-petclinic -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: petclinic-db
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 5Gi
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: petclinic-db
spec:
  replicas: 1
  strategy:
    type: Recreate
  selector:
    matchLabels:
      app: petclinic-db
  template:
    metadata:
      labels:
        app: petclinic-db
    spec:
      containers:
        - name: postgresql
          image: registry.redhat.io/rhel10/postgresql-16
          ports:
            - containerPort: 5432
          env:
            - name: POSTGRESQL_DATABASE
              value: petclinic
            - name: POSTGRESQL_USER
              valueFrom:
                secretKeyRef:
                  name: petclinic-db
                  key: POSTGRES_USER
            - name: POSTGRESQL_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: petclinic-db
                  key: POSTGRES_PASS
          readinessProbe:
            exec:
              command: ["/usr/libexec/check-container"]
          resources:
            requests:
              cpu: 100m
              memory: 256Mi
            limits:
              memory: 512Mi
          volumeMounts:
            - name: data
              mountPath: /var/lib/pgsql/data
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: petclinic-db
EOF

oc create service clusterip petclinic-db --tcp=5432:5432 -n poc-petclinic
oc rollout status deployment/petclinic-db -n poc-petclinic
```

## 3. Build and deploy the application

`oc new-app` with `<builder>~<repository>` creates a build configuration, an image stream, a deployment, and a service. The OpenJDK 21 builder image runs the Maven build and packages the result into a new image:

```shell
oc new-app registry.access.redhat.com/ubi10/openjdk-21~https://github.com/spring-projects/spring-petclinic.git \
  --name=petclinic -n poc-petclinic

oc logs -f buildconfig/petclinic -n poc-petclinic    # Maven downloads dependencies, then "Push successful"
```

Connect the application to the database with the `postgres` Spring profile and the secret, and give it resources and health probes. Each change rolls out a new pod:

```shell
oc set env deployment/petclinic SPRING_PROFILES_ACTIVE=postgres -n poc-petclinic
oc set env deployment/petclinic --from=secret/petclinic-db -n poc-petclinic
oc set resources deployment/petclinic --requests=cpu=250m,memory=512Mi --limits=memory=1Gi -n poc-petclinic
oc set probe deployment/petclinic --readiness --get-url=http://:8080/actuator/health/readiness \
  --initial-delay-seconds=20 -n poc-petclinic
oc set probe deployment/petclinic --liveness --get-url=http://:8080/actuator/health/liveness \
  --initial-delay-seconds=60 -n poc-petclinic

oc rollout status deployment/petclinic -n poc-petclinic
```

## 4. Publish it with a route

The builder image exposes ports 8080 and 8443, so the route names the HTTP port. Without `--port`, the router also sends requests to 8443, and some fail:

```shell
oc create route edge petclinic --service=petclinic --port=8080-tcp -n poc-petclinic
PETCLINIC=https://$(oc get route petclinic -n poc-petclinic -o jsonpath='{.spec.host}')
curl -sk -o /dev/null -w '%{http_code}\n' ${PETCLINIC}    # 200
echo ${PETCLINIC}
```

Open the URL in a browser, go to **Find owners** > **Add owner**, and add an owner.

## 5. Show that the data persists

Delete the application pod and the database pod. Both come back, and the owner you added is still there, because the data is on the persistent volume:

```shell
oc delete pod -l deployment=petclinic -n poc-petclinic
oc delete pod -l app=petclinic-db -n poc-petclinic
oc rollout status deployment/petclinic-db -n poc-petclinic
oc rollout status deployment/petclinic -n poc-petclinic

oc rsh -n poc-petclinic deployment/petclinic-db \
  psql -d petclinic -c 'SELECT first_name, last_name FROM owners ORDER BY id DESC LIMIT 3;'
```

To build a new version after a change in the repository, run `oc start-build petclinic --follow -n poc-petclinic`. The deployment rolls out the new image automatically when the build finishes.

## Clean up

```shell
oc delete project poc-petclinic
```

## Troubleshooting

| Symptom                                           | Check                                                                                                                                                  |
| :---                                              | :---                                                                                                                                                   |
| The build fails while cloning or downloading      | The nodes cannot reach `github.com` or `repo.maven.apache.org`, or need a proxy. Run `oc logs -f buildconfig/petclinic -n poc-petclinic`               |
| The build fails at `Pushing image`                | The internal registry is not available. Run `oc get co image-registry` and see [Registry](../configuration/registry.md)                                |
| The database pod stays `Pending`                  | The PVC is not bound. Run `oc get pvc -n poc-petclinic` and check that a default storage class exists                                                  |
| The application pod restarts with database errors | The database is not ready, or the secret values do not match. Run `oc logs deployment/petclinic -n poc-petclinic` and `oc get pods -n poc-petclinic`   |
| The route returns `503` or fails on some requests | No pod is ready, or the route has no `--port`. Run `oc get endpoints petclinic -n poc-petclinic` and `oc get route petclinic -o yaml -n poc-petclinic` |
| Owners disappear after a pod restart              | The application is not using the `postgres` profile. Run `oc set env deployment/petclinic --list -n poc-petclinic` and check `SPRING_PROFILES_ACTIVE`  |

## More information

- [Using build strategies](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/builds_using_buildconfig/build-strategies) — how S2I builds work, incremental builds, and build environment variables.
- [Performing and configuring basic builds](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/builds_using_buildconfig/basic-build-operations) — starting, canceling, and viewing builds, and reading build logs.
- [Creating applications](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/building_applications/creating-applications) — `oc new-app` from source code, images, and templates.
- [Spring PetClinic on GitHub](https://github.com/spring-projects/spring-petclinic) — the application source, its database profiles, and configuration properties.
