# Deploy a VM with a web server

Create a Red Hat Enterprise Linux (RHEL) 9 virtual machine that runs a web server, publish it through a route like a container, log in to it, and live-migrate it to another node while it keeps serving. It takes about 20 minutes, most of it the first disk import.

## Before you start

- OpenShift Virtualization is installed and configured, as on the [OpenShift Virtualization](../configuration/virtualization.md) page, with a default storage class for virtualization that supports ReadWriteMany, such as ODF Ceph RBD.
- The RHEL 9 boot source is available:

    ```shell
    oc get datasource rhel9 -n openshift-virtualization-os-images    # exists, and Ready
    ```

- `virtctl` is installed on the installation host. Download it from **?** > **Command Line Tools** in the web console.
- You have the SSH key pair `~/.ssh/ocp-poc` from the installation.
- To live-migrate in step 4, you need the `cluster-admin` role or the `kubevirt.io:migrate` cluster role. A cluster administrator can grant it after you create the project in step 1, with `oc create rolebinding kvmigrate --clusterrole=kubevirt.io:migrate --user=<user> -n poc-vm`.

## 1. Create the VM

The VM uses the `u1.small` instance type (1 vCPU, 2 GiB) and the `rhel.9` preference, which sets the disk bus and other RHEL defaults. cloud-init adds your SSH key and starts a small web server on port 8080 as a systemd service, so it starts again after a reboot. The `app: web-vm` label goes on the VM's pod, and the service in step 2 selects it.

```shell
oc new-project poc-vm
SSH_KEY=$(cat ~/.ssh/ocp-poc.pub)

oc apply -n poc-vm -f - <<EOF
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: web-vm
spec:
  runStrategy: Always
  instancetype:
    name: u1.small
  preference:
    name: rhel.9
  dataVolumeTemplates:
    - metadata:
        name: web-vm-rootdisk
      spec:
        sourceRef:
          kind: DataSource
          name: rhel9
          namespace: openshift-virtualization-os-images
        storage:
          resources:
            requests:
              storage: 30Gi
  template:
    metadata:
      labels:
        app: web-vm
    spec:
      domain:
        devices: {}
      volumes:
        - name: rootdisk
          dataVolume:
            name: web-vm-rootdisk
        - name: cloudinit
          cloudInitNoCloud:
            userData: |
              #cloud-config
              user: cloud-user
              ssh_authorized_keys:
                - ${SSH_KEY}
              write_files:
                - path: /etc/systemd/system/web.service
                  content: |
                    [Unit]
                    Description=POC web server
                    After=network-online.target
                    [Service]
                    ExecStartPre=/bin/sh -c 'mkdir -p /srv/www && echo "<h1>Hello from %H</h1>" > /srv/www/index.html'
                    ExecStart=/usr/bin/python3 -m http.server 8080 --directory /srv/www
                    Restart=always
                    [Install]
                    WantedBy=multi-user.target
              runcmd:
                - systemctl daemon-reload
                - systemctl enable --now web.service
                - firewall-cmd --permanent --add-port=8080/tcp && firewall-cmd --reload || true
EOF

oc wait vm/web-vm -n poc-vm --for=condition=Ready --timeout=900s
oc get vmi -n poc-vm -o wide    # Running, with the node and the pod IP address
```

The first VM from a boot source clones the golden image, which can take several minutes. Give cloud-init another minute after the VM is ready.

!!! info "Create the VM from the web console instead"

    Go to **Virtualization** > **Catalog**, select the **Red Hat Enterprise Linux 9** boot source, choose the **u1.small** instance type, add your public SSH key, and click **Create VirtualMachine**. A VM created this way does not run the web server; install one after you log in.

## 2. Publish it with a route

A VM on the pod network gets a service and a route exactly like a container:

```shell
oc create service clusterip web-vm --tcp=8080:8080 -n poc-vm    # selects app=web-vm
oc create route edge web-vm --service=web-vm -n poc-vm

WEB=https://$(oc get route web-vm -n poc-vm -o jsonpath='{.spec.host}')
curl -sk ${WEB}        # Hello from web-vm
```

The route uses the default ingress certificate, so `curl` needs `-k` until you replace it with [cert-manager](../configuration/cert-manager.md).

## 3. Log in to the VM

=== "SSH"

    `virtctl ssh` tunnels through the API server, so the VM needs no external address:

    ```shell
    virtctl ssh -n poc-vm cloud-user@vm/web-vm -i ~/.ssh/ocp-poc
    systemctl status web.service
    ```

=== "Serial console"

    The serial console works even when the network inside the VM does not. The VM has no password, so this shows the boot messages and a login prompt. Press `Ctrl+]` to leave.

    ```shell
    virtctl console web-vm -n poc-vm
    ```

In the web console, **Virtualization** > **VirtualMachines** > **web-vm** shows the VM's status, metrics, and a graphical **Console** tab.

## 4. Live-migrate the VM

Live migration moves a running VM to another node without stopping it. OpenShift uses it to drain nodes for updates and maintenance. Check that the VM can migrate; this needs a ReadWriteMany disk:

```shell
oc get vmi web-vm -n poc-vm -o jsonpath='{.status.conditions[?(@.type=="LiveMigratable")].status}{"\n"}'    # True
```

In a second terminal, poll the route once a second:

```shell
WEB=https://$(oc get route web-vm -n poc-vm -o jsonpath='{.spec.host}')
while true; do echo "$(date +%T) $(curl -sk -o /dev/null -w '%{http_code}' --max-time 2 ${WEB})"; sleep 1; done
```

In the first terminal, start the migration and watch the VM change nodes:

```shell
virtctl migrate web-vm -n poc-vm
oc get vmim -n poc-vm -w        # phase Succeeded; press Ctrl+C to stop
oc get vmi -n poc-vm -o wide    # a different node
```

The route keeps working, because the service follows the VM to its new pod. Expect a few failed requests during the switch: pod network traffic pauses briefly and the pod IP address changes. The VM keeps its uptime and memory state.

## 5. Stop and start the VM

```shell
virtctl stop web-vm -n poc-vm
oc get vm -n poc-vm             # Stopped; the disk stays
virtctl start web-vm -n poc-vm
oc wait vm/web-vm -n poc-vm --for=condition=Ready --timeout=300s
curl -sk ${WEB}                 # the web server is back after the boot
```

## Clean up

```shell
oc delete project poc-vm        # deletes the VM and its disk
```

## Troubleshooting

| Symptom                                      | Check                                                                                                                                    |
| :---                                         | :---                                                                                                                                     |
| The VM stays `Provisioning`                  | The disk is still cloning, or the PVC is `Pending`. Run `oc get dv,pvc -n poc-vm` and check the default storage class                    |
| `datasource rhel9` is not found or not ready | The boot source has not imported. Run `oc get dataimportcron -n openshift-virtualization-os-images` and check the nodes' internet access |
| The route returns `503`                      | The service selects no pod. Run `oc get endpoints web-vm -n poc-vm`, and check the `app: web-vm` label on the `virt-launcher` pod        |
| The route returns `502` or times out         | The web server or firewall in the VM. Log in and run `systemctl status web.service` and `sudo firewall-cmd --list-ports`                 |
| `virtctl ssh` asks for a password or fails   | The key did not get into cloud-init. Check the `ssh_authorized_keys` line in `oc get vm web-vm -n poc-vm -o yaml`, then recreate the VM  |
| `LiveMigratable` is `False`                  | Run `oc get vmi web-vm -n poc-vm -o yaml` and read the condition message. A ReadWriteOnce disk is the usual cause                        |

## More information

- [Creating virtual machines](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/creating-virtual-machines) — instance types and preferences, boot sources, cloud-init, and creating VMs from the web console or the CLI.
- [Managing VMs](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/managing-vms) — connecting with SSH and the console, editing, snapshots, and VM power states.
- [Live migration](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/live-migration) — migration requirements, policies, limits, and monitoring.
- [Virtualization networking](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/networking) — exposing VMs with services, and connecting them to secondary networks.
