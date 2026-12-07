# Deploy a web server

Deploy a containerized Apache web server, publish it through a route, and use it to show the basics of running applications on OpenShift: scaling, self-healing, and rolling updates without downtime. It takes about 15 minutes.

## Before you start

- You are logged in with `oc` as a user who can create projects.
- The worker nodes can pull from `registry.access.redhat.com`, or the image is mirrored to your mirror registry.

## 1. Create a project and the web page

A project is a namespace with its own access control and quotas. The web page goes in a config map, so you can change it without building a new image:

```shell
oc new-project poc-web

cat > index.html <<'EOF'
<html><body><h1>Hello from OpenShift</h1><p>Version 1</p></body></html>
EOF
oc create configmap web-content --from-file=index.html -n poc-web
```

## 2. Deploy the web server

The deployment runs two replicas of the Red Hat Universal Base Image (UBI) Apache image, spread across worker nodes. The image runs as a random non-root user and listens on port 8080.

```shell
oc apply -n poc-web -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: web
      containers:
        - name: httpd
          image: registry.access.redhat.com/ubi10/httpd-24
          ports:
            - containerPort: 8080
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              memory: 256Mi
          readinessProbe:
            httpGet:
              path: /
              port: 8080
          livenessProbe:
            httpGet:
              path: /
              port: 8080
          volumeMounts:
            - name: content
              mountPath: /var/www/html
      volumes:
        - name: content
          configMap:
            name: web-content
EOF

oc rollout status deployment/web -n poc-web
oc get pods -n poc-web -o wide    # two pods Running, on different nodes
```

| Setting                     | Why                                                                            |
| :---                        | :---                                                                           |
| `replicas: 2`               | One pod can restart or move while the other serves traffic                     |
| `topologySpreadConstraints` | Puts the replicas on different nodes, so a node drain does not take both down  |
| `resources`                 | Requests reserve capacity for scheduling; the memory limit stops a runaway pod |
| `readinessProbe`            | The pod gets traffic only after it answers on port 8080                        |
| `livenessProbe`             | OpenShift restarts the container if it stops answering                         |

## 3. Publish it with a route

A service gives the pods one stable address in the cluster. A route publishes the service on the ingress wildcard domain with TLS:

```shell
oc expose deployment web --port=8080 -n poc-web
oc create route edge web --service=web -n poc-web

WEB=https://$(oc get route web -n poc-web -o jsonpath='{.spec.host}')
echo ${WEB}            # https://web-poc-web.apps.poc.ocp.example.com
curl -sk ${WEB}        # Hello from OpenShift, Version 1
```

The route uses the default ingress certificate. Drop `-k` once you have replaced it with [cert-manager](../configuration/cert-manager.md). Open the URL in a browser to see the page.

## 4. Scale and self-heal

Scale out, then delete a pod and watch OpenShift replace it:

```shell
oc scale deployment/web --replicas=3 -n poc-web
oc get pods -n poc-web -o wide

oc delete pod -n poc-web $(oc get pods -n poc-web -l app=web -o name | head -1 | cut -d/ -f2)
oc get pods -n poc-web -w    # a new pod starts within seconds; press Ctrl+C to stop
```

In the web console, **Workloads** > **Deployments** > **web** shows the same: the pod count, and a scale control to change it.

## 5. Roll out a new version without downtime

In a second terminal, poll the route once a second:

```shell
WEB=https://$(oc get route web -n poc-web -o jsonpath='{.spec.host}')
while true; do echo "$(date +%T) $(curl -sk -o /dev/null -w '%{http_code}' --max-time 2 ${WEB}) $(curl -sk --max-time 2 ${WEB} | grep -o 'Version [0-9]*')"; sleep 1; done
```

In the first terminal, update the page and roll out new pods:

```shell
sed -i 's/Version 1/Version 2/' index.html
oc create configmap web-content --from-file=index.html -n poc-web --dry-run=client -o yaml | oc replace -f -
oc rollout restart deployment/web -n poc-web
oc rollout status deployment/web -n poc-web
```

The loop keeps printing `200` while the version changes from 1 to 2. OpenShift starts each new pod and waits for its readiness probe before it stops an old one.

!!! info "Roll back"

    Every rollout is a revision. Go back to the previous one:

    ```shell
    oc rollout history deployment/web -n poc-web
    oc rollout undo deployment/web -n poc-web
    ```

    A rollback restores the pod template, not the config map. Here, that restarts the pods but keeps Version 2, because the page lives in the config map.

## Clean up

```shell
oc delete project poc-web
```

## Troubleshooting

| Symptom                            | Check                                                                                                                          |
| :---                               | :---                                                                                                                           |
| Pods show `ImagePullBackOff`       | The nodes cannot reach `registry.access.redhat.com`, or the image is not mirrored. Run `oc describe pod <pod_name> -n poc-web` |
| Pods are `Running` but not `Ready` | The readiness probe fails. Run `oc logs <pod_name> -n poc-web`                                                                 |
| The route returns `503`            | No pod is ready, or the service selects no pods. Run `oc get endpoints web -n poc-web`                                         |
| The route name does not resolve    | The `*.apps` wildcard DNS record is missing. See [Networking](../prerequisites/networking.md#requests-for-other-teams)         |
| All replicas run on one node       | Only one worker had room. `ScheduleAnyway` allows this; check `oc describe nodes` for capacity                                 |

## More information

- [Deployments](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/building_applications/deployments) — deployment strategies, rollouts and rollbacks, and blue-green and canary releases.
- [Routes](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/ingress_and_load_balancing/routes) — edge, passthrough, and re-encrypt routes, custom certificates, and route annotations.
- [Building applications](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/building_applications/index) — projects, quotas, health probes, and the other ways to create applications, such as from source code.
