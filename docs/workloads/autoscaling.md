# Pod autoscaling

OpenShift can size an application automatically in two directions. The horizontal pod autoscaler (HPA) adds and removes pods as load changes. The Vertical Pod Autoscaler (VPA) learns how much CPU and memory each pod really uses and changes its resource requests, in place when it can. This workshop puts load on a small web application, watches each autoscaler react, and shows when to use which.

| Part                                                                | Autoscaler                          | What you see                                         | Time       |
| :---                                                                | :---                                | :---                                                 | ---:       |
| [1. Horizontal pod autoscaling](#part-1-horizontal-pod-autoscaling) | `HorizontalPodAutoscaler`, built in | Pods scale out under load and back in when it stops  | 20 minutes |
| [2. Vertical pod autoscaling](#part-2-vertical-pod-autoscaling)     | Vertical Pod Autoscaler Operator    | Pod CPU and memory requests change without a restart | 25 minutes |
| [3. Use them together](#part-3-use-them-together)                   | Both                                | Which autoscaler to use for which workload           | 5 minutes  |

## Before you start

- You are logged in with `oc` as a user who can create projects. Part 2 also needs the `cluster-admin` role once, to install the Operator.
- The worker nodes can pull `registry.access.redhat.com/ubi10/ubi`, or it is mirrored to your mirror registry.
- Cluster monitoring is running, which it is by default. Both autoscalers read pod CPU and memory from it.

## How pod autoscaling works

- **Requests are the yardstick.** The HPA measures CPU use as a percentage of each pod's CPU request. A pod without a request cannot be autoscaled.
- **HPA changes the pod count.** Every 15 seconds it computes `desired replicas = ceil(current replicas × current use ÷ target use)`, within the minimum and maximum you set. It waits before scaling in, so short dips do not remove pods.
- **VPA changes the pod size.** Its recommender watches CPU and memory use over time and works out a target request. Its updater applies that target to running pods, in place when possible, and its admission controller applies it to new pods.
- **Each fixes a different problem.** The HPA handles changes in load. The VPA corrects requests that someone guessed wrong, which waste capacity when too high and starve the pod when too low.

## Set up the application

Both parts use the same application: a small Python web server that burns about 10 ms of CPU on each request, and a load generator that sends a fixed number of requests per second, set by its `RATE` variable. Changing `RATE` is how you turn the load up and down.

```shell
oc new-project autoscale-demo

cat > app.py <<'EOF'
import math, socket
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        sum(math.sqrt(i) for i in range(200000))    # about 10 ms of CPU
        body = (socket.gethostname() + "\n").encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass

ThreadingHTTPServer(("", 8080), Handler).serve_forever()
EOF

cat > load.py <<'EOF'
import os, threading, time, urllib.request

url, rate = os.environ["TARGET"], float(os.environ["RATE"])

def hit():
    try:
        urllib.request.urlopen(url, timeout=10).read()
    except Exception:
        pass

while True:
    threading.Thread(target=hit, daemon=True).start()
    time.sleep(1 / rate)
EOF

oc create configmap scripts --from-file=app.py --from-file=load.py -n autoscale-demo
```

Define a helper that creates a deployment running one of the scripts, with optional environment variables:

```shell
deploy() {  # deploy <name> <script> [VAR=value ...]
  local name=$1 script=$2
  shift 2
  oc apply -n autoscale-demo -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
spec:
  replicas: 1
  selector:
    matchLabels:
      app: ${name}
  template:
    metadata:
      labels:
        app: ${name}
    spec:
      containers:
        - name: app
          image: registry.access.redhat.com/ubi10/ubi
          command: ["python3", "/scripts/${script}"]
          volumeMounts:
            - name: scripts
              mountPath: /scripts
      volumes:
        - name: scripts
          configMap:
            name: scripts
EOF
  [ $# -eq 0 ] || oc set env deployment/${name} -n autoscale-demo "$@"
}
```

## Part 1: Horizontal pod autoscaling

### 1.1 Deploy the application

Deploy `web` with a CPU request of 100 millicores (`100m`) and a limit of `200m`, and expose it on port 8080:

```shell
deploy web app.py
oc set resources deployment/web --requests=cpu=100m,memory=64Mi --limits=cpu=200m,memory=128Mi -n autoscale-demo
oc expose deployment/web --port=8080 -n autoscale-demo
oc rollout status deployment/web -n autoscale-demo
```

Create the load generator with no load yet:

```shell
deploy load load.py TARGET=http://web:8080/ RATE=1
oc scale deployment/load --replicas=0 -n autoscale-demo
```

### 1.2 Create the horizontal pod autoscaler

The HPA keeps average CPU use at 50% of the request, between 1 and 8 pods. The scale-in window is 60 seconds so the workshop moves quickly; the default is 5 minutes.

```shell
oc apply -n autoscale-demo -f - <<'EOF'
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: web
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: web
  minReplicas: 1
  maxReplicas: 8
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 50
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 60
EOF
```

In a second terminal, watch the HPA. Leave it running for the rest of Part 1:

```shell
oc get hpa web -n autoscale-demo -w
```

After a minute, `TARGETS` shows `cpu: 0%/50%` or close to it, with 1 replica. Until the first metrics arrive it shows `<unknown>`.

!!! info "Create the HPA from the web console instead"

    Go to **Workloads** > **HorizontalPodAutoscalers**, select the `autoscale-demo` project, click **Create HorizontalPodAutoscaler**, and switch to **YAML view** to paste the same YAML. You can also select the `web` deployment in the **Topology** view and choose **Add HorizontalPodAutoscaler** from the **Actions** menu.

### 1.3 Turn up the load

Send 20 requests per second. At about 10 ms each, that is about `200m` of CPU, or four pods at 50% of `100m`:

```shell
oc set env deployment/load RATE=20 -n autoscale-demo
oc scale deployment/load --replicas=1 -n autoscale-demo
```

In the watch terminal, `TARGETS` climbs well above 50%, then `REPLICAS` rises over the next minute or two. Check the pods and their CPU use:

```shell
oc get pods -n autoscale-demo -l app=web
oc adm top pods -n autoscale-demo -l app=web
```

The HPA scales up in steps: each new pod takes load from the others, so average use drops toward 50% and the count settles. CPU speed varies between servers; if the HPA stops at one or two pods, raise `RATE`.

### 1.4 Hit the maximum

Triple the load. The HPA wants more than 8 pods but stops at the maximum:

```shell
oc set env deployment/load RATE=60 -n autoscale-demo
oc describe hpa web -n autoscale-demo
```

Look for `ScalingLimited  True  TooManyReplicas` in the conditions, and the scaling decisions under `Events`. In production, set `maxReplicas` to what the application and the cluster can carry; the HPA never goes past it.

### 1.5 Stop the load

```shell
oc scale deployment/load --replicas=0 -n autoscale-demo
```

`TARGETS` drops to near 0% at once, but `REPLICAS` holds for the 60-second window, then drops back to 1. The window stops the HPA from removing pods during a short lull and adding them back moments later.

## Part 2: Vertical pod autoscaling

### 2.1 Install the Vertical Pod Autoscaler Operator

As a user with the `cluster-admin` role, in the web console:

1. Go to **Ecosystem** > **Software Catalog**.
2. Type `VerticalPodAutoscaler` in the filter box and click the tile.
3. Click **Install**, keep **Operator recommended Namespace** (`openshift-vertical-pod-autoscaler`), and click **Install**.

The Operator creates its default instance, `VerticalPodAutoscalerController` named `default`, by itself. Check that the Operator and the three VPA components are running:

```shell
oc get pods -n openshift-vertical-pod-autoscaler
# vertical-pod-autoscaler-operator, vpa-admission-plugin-default, vpa-recommender-default, vpa-updater-default Running
```

### 2.2 Deploy an undersized application

Deploy `sized` with requests that are far too small, `10m` of CPU and `32Mi` of memory, and two replicas. By default the VPA only updates workloads with at least two replicas, so it never takes down the only pod.

```shell
deploy sized app.py
oc set resources deployment/sized --requests=cpu=10m,memory=32Mi -n autoscale-demo
oc scale deployment/sized --replicas=2 -n autoscale-demo
oc expose deployment/sized --port=8080 -n autoscale-demo

deploy load-sized load.py TARGET=http://sized:8080/ RATE=10
oc rollout status deployment/sized -n autoscale-demo
```

Ten requests per second is about `100m` of CPU, or `50m` per pod: five times the request. Define a command that shows each pod's requests, the resources the kubelet actually gave it, and its restart count:

```shell
sizes() {
  oc get pods -n autoscale-demo -l app=sized -o custom-columns='POD:.metadata.name,CPU REQ:.spec.containers[0].resources.requests.cpu,MEM REQ:.spec.containers[0].resources.requests.memory,CPU ALLOC:.status.containerStatuses[0].resources.requests.cpu,RESTARTS:.status.containerStatuses[0].restartCount'
}
sizes    # 10m and 32Mi on both pods
```

### 2.3 Get a recommendation

Start in `Off` mode: the VPA recommends but changes nothing. `minAllowed` and `maxAllowed` keep its recommendations within limits you set.

```shell
oc apply -n autoscale-demo -f - <<'EOF'
apiVersion: autoscaling.k8s.io/v1
kind: VerticalPodAutoscaler
metadata:
  name: sized
spec:
  targetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: sized
  updatePolicy:
    updateMode: "Off"
  resourcePolicy:
    containerPolicies:
      - containerName: "*"
        minAllowed:
          cpu: 10m
          memory: 32Mi
        maxAllowed:
          cpu: "1"
          memory: 1Gi
EOF
```

After 2 to 5 minutes, the recommendation appears:

```shell
oc get vpa sized -n autoscale-demo    # MODE Off, CPU and MEM show the target, PROVIDED True
oc get vpa sized -n autoscale-demo -o jsonpath='{.status.recommendation.containerRecommendations[0]}{"\n"}'
```

| Value            | Meaning                                                                       |
| :---             | :---                                                                          |
| `target`         | The request the VPA would set                                                 |
| `lowerBound`     | Below this the pod is undersized. The VPA updates pods whose request is lower |
| `upperBound`     | Above this the pod is oversized. The VPA updates pods whose request is higher |
| `uncappedTarget` | The target before `minAllowed` and `maxAllowed` are applied                   |

The CPU target is several times `10m`. The memory target is at least `250Mi`, even though the app uses less: the default VPA instance never recommends less than `25m` of CPU or `250Mi` of memory per pod. `Off` mode on its own is useful: run it for a week on an existing application to find out what its requests should be.

### 2.4 Apply it in place

Switch the VPA to `InPlaceOrRecreate`. It resizes running pods without restarting them, and recreates a pod only when an in-place resize is not possible:

```shell
oc patch vpa sized -n autoscale-demo --type=merge -p '{"spec":{"updatePolicy":{"updateMode":"InPlaceOrRecreate"}}}'
watch -n 10 'oc get pods -n autoscale-demo -l app=sized -o custom-columns="POD:.metadata.name,CPU REQ:.spec.containers[0].resources.requests.cpu,MEM REQ:.spec.containers[0].resources.requests.memory,RESTARTS:.status.containerStatuses[0].restartCount"'
```

Within a couple of minutes, the VPA updater resizes each pod to the target. The pod names stay the same and `RESTARTS` stays at `0`: the same containers now have a bigger CPU and memory allocation. Press `Ctrl+C` to stop the watch, and confirm the kubelet applied it with `sizes`.

| Mode                | When the VPA applies the target                                                                                                                       |
| :---                | :---                                                                                                                                                  |
| `Off`               | Never. It only recommends                                                                                                                             |
| `Initial`           | Only when a pod is created, such as on a rollout or a restart                                                                                         |
| `InPlaceOrRecreate` | At any time. It resizes running pods, and recreates them when it cannot, such as when the node has no room or the change would lower the memory limit |
| `Recreate`          | At any time, by evicting and recreating the pod                                                                                                       |
| `Auto`              | Deprecated. Use `InPlaceOrRecreate` or `Recreate`                                                                                                     |

### 2.5 Change the load

Cut the load to a tenth and watch the recommendation follow it down:

```shell
oc set env deployment/load-sized RATE=1 -n autoscale-demo
oc get vpa sized -n autoscale-demo -w    # CPU falls over several minutes
```

The recommender reacts more slowly than the HPA by design: it works from a usage history that decays over hours, so the VPA does not resize pods for every spike. It updates a pod again only when the pod's request falls outside the new `lowerBound` and `upperBound`. Press `Ctrl+C` when you have seen the change.

## Part 3: Use them together

Do not let an HPA and a VPA both act on CPU or memory for the same deployment. The VPA raises the request, which lowers the HPA's utilization percentage, which removes pods, which raises use per pod: they fight. Instead:

| Workload                                                    | Use                                                                                                                                                      |
| :---                                                        | :---                                                                                                                                                     |
| Stateless, and load varies, such as a web frontend          | HPA on CPU. Run a VPA in `Off` mode for a while first to set the right requests, then delete the VPA                                                     |
| A single instance that cannot scale out, such as a database | VPA in `Initial` mode, or `InPlaceOrRecreate` after you set `minReplicas: 1` on the VPA instance. A resize that cannot happen in place recreates the pod |
| Requests are unknown, such as an application being migrated | VPA in `Off` mode, then set the requests from its recommendation                                                                                         |
| Scale on queue length or requests per second, not CPU       | The Custom Metrics Autoscaler Operator for horizontal scaling. A VPA on CPU and memory can then run alongside it                                         |

## Clean up

```shell
oc delete project autoscale-demo
```

To remove the VPA, uninstall the Operator from **Ecosystem** > **Installed Operators**. Pods it resized keep their requests until they are recreated.

## Troubleshooting

| Symptom                                       | Check                                                                                                                                           |
| :---                                          | :---                                                                                                                                            |
| HPA `TARGETS` stays `<unknown>`               | The pods have no CPU request, or metrics are not ready yet. Run `oc describe hpa web -n autoscale-demo` and `oc adm top pods -n autoscale-demo` |
| The HPA does not scale above one or two pods  | The servers are faster than the example assumes. Raise `RATE`, and check `oc adm top pods` on the `load` pod                                    |
| The HPA scales up and down repeatedly         | Lengthen `stabilizationWindowSeconds` under `behavior.scaleDown`                                                                                |
| New pods stay `Pending`                       | The workers have no room for more requests. Run `oc describe pod <pod_name> -n autoscale-demo`, or lower `maxReplicas`                          |
| The VPA shows no recommendation               | Wait 5 minutes. Check that the VPA pods run in `openshift-vertical-pod-autoscaler` and that the pods have load                                  |
| The VPA recommends but never updates the pods | The mode is `Off` or `Initial`, or the deployment has fewer than two replicas                                                                   |
| The pods are recreated instead of resized     | An in-place resize was not possible: the node lacked room, or the change lowered the memory limit. Run `oc get events -n autoscale-demo`        |

## More information

- [Automatically scaling pods with the horizontal pod autoscaler](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/nodes/working-with-pods#nodes-pods-autoscaling) — supported metrics, scaling policies and stabilization windows, memory-based scaling, and HPA status conditions.
- [Automatically adjust pod resource levels with the vertical pod autoscaler](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/nodes/working-with-pods#nodes-pods-vertical-autoscaler-about_nodes-pods-vertical-autoscaler) — VPA modes, the in-place mode and when it falls back to recreating pods, the instance settings such as `minReplicas`, and tuning the recommender.
- [Adjust pod resource levels without pod disruption](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/nodes/working-with-pods#nodes-pods-adjust-resources-in-place) — in-place pod resize and container resize policies.
- [Custom Metrics Autoscaler Operator](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/nodes/automatically-scaling-pods-with-the-custom-metrics-autoscaler-operator) — scaling on Prometheus queries, Kafka lag, CPU, and memory, including scaling to zero.
