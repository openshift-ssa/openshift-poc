# Deploy a virtual appliance

Many products, such as firewalls, load balancers, and monitoring tools, ship as a virtual appliance: a prebuilt VM image, often an OVA file made for VMware. This page imports an appliance's disk into OpenShift Virtualization and runs it as a VM next to your containers. It takes about 30 minutes, most of it the disk upload.

## Choose the import method

Check what the vendor offers before you start. Converting a vendor's OVA may break your support agreement with that vendor.

| What you have                                              | Use                                                                                                                                                                       |
| :---                                                       | :---                                                                                                                                                                      |
| A QCOW2 or raw image from the vendor, for KVM or OpenStack | **This page.** Skip the conversion. This is the method Red Hat recommends                                                                                                 |
| An OVA exported from VMware vSphere                        | The Migration Toolkit for Virtualization OVA provider, which converts the VM and adds VirtIO drivers. See [Migration Toolkit for Virtualization](../configuration/mtv.md) |
| Only an OVA from a vendor                                  | **This page**, including the conversion. MTV supports only OVAs created by vSphere                                                                                        |

## Before you start

- OpenShift Virtualization is installed and configured, as on the [OpenShift Virtualization](../configuration/virtualization.md) page.
- `virtctl` is installed on the installation host. Download it from **?** > **Command Line Tools** in the web console.
- The appliance file is on the installation host, and you have its documentation: the CPU, memory, and disk it needs, whether it boots with BIOS or UEFI, and how to give it an IP address.
- To convert an OVA, install `qemu-img`:

    ```shell
    sudo dnf install -y qemu-img
    ```

This page uses the example files `appliance.ova` or `appliance.qcow2` and the project `poc-appliance`.

## 1. Read the appliance's hardware

An OVA is a tar archive with an `.ovf` XML descriptor, one or more `.vmdk` disks, and an optional `.mf` checksum file. Extract it and read the hardware settings:

```shell
mkdir -p ~/poc/appliance && cd ~/poc/appliance
tar xvf /path/to/appliance.ova
grep -E 'ResourceType|VirtualQuantity|ResourceSubType|ovf:capacity=|firmware' *.ovf
```

| Look for                               | Meaning                                       | Set in the VM in step 4 |
| :---                                   | :---                                          | :---                    |
| `ResourceType` `3`, `VirtualQuantity`  | Number of vCPUs                               | `cpu.cores`             |
| `ResourceType` `4`, `VirtualQuantity`  | Memory, usually in MB                         | `memory.guest`          |
| `ovf:capacity` on each disk            | Disk size; one entry per disk                 | One uploaded disk each  |
| `ResourceType` `10`, `ResourceSubType` | Network adapters and model, such as `VmxNet3` | One interface each      |
| `vmw:key="firmware"` `vmw:value="efi"` | UEFI boot. Without it, BIOS                   | `firmware.bootloader`   |

If you have a QCOW2 image from the vendor, take these values from the vendor's documentation instead.

## 2. Convert the disk

OpenShift Virtualization imports QCOW2, raw, and ISO images, not VMDK. Convert each disk, then note its virtual size:

```shell
qemu-img convert -p -f vmdk -O qcow2 appliance-disk1.vmdk appliance.qcow2
qemu-img info appliance.qcow2    # note "virtual size"
```

Skip this step for a vendor QCOW2 image, but still run `qemu-img info` on it.

## 3. Upload the disk

Create the project, then upload the image into a new data volume. The size must be larger than the virtual size from `qemu-img info`. The data volume uses the default storage class for virtualization:

```shell
oc new-project poc-appliance
virtctl image-upload dv appliance-rootdisk -n poc-appliance \
  --size=60Gi \
  --image-path=appliance.qcow2
oc get dv,pvc -n poc-appliance    # PHASE Succeeded, PVC Bound
```

`virtctl` uploads through the CDI upload proxy route, so it must trust the ingress certificate. Until you replace it with [cert-manager](../configuration/cert-manager.md), add `--insecure`. For an appliance with several disks, upload each one to its own data volume.

!!! info "Import from a web server or upload in the web console"

    If the image is on an HTTP or HTTPS server that the cluster can reach, import it without copying it to the installation host first:

    ```yaml
    apiVersion: cdi.kubevirt.io/v1beta1
    kind: DataVolume
    metadata:
      name: appliance-rootdisk
      namespace: poc-appliance
    spec:
      source:
        http:
          url: https://images.example.com/appliance.qcow2
      storage:
        resources:
          requests:
            storage: 60Gi
    ```

    To upload from a browser instead, go to **Storage** > **PersistentVolumeClaims**, click **Create PersistentVolumeClaim** > **With Data upload form**, select the file, and enter the name `appliance-rootdisk`, the storage class, and the size.

## 4. Create the VM

Set the CPU, memory, and firmware from step 1. This example attaches the appliance to the pod network, for access through a route, and to the `vlan100` virtual machine network, for a static IP address on your data center network. Create the `vlan100` network attachment definition in this project first, as on the [OpenShift Virtualization](../configuration/virtualization.md#4-create-the-virtual-machine-network) page with `metadata.namespace` changed to `poc-appliance`, or remove it from the YAML.

```shell
oc apply -n poc-appliance -f - <<'EOF'
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: appliance
spec:
  runStrategy: Always
  template:
    metadata:
      labels:
        app: appliance
    spec:
      domain:
        cpu:
          cores: 2
        memory:
          guest: 4Gi
        firmware:
          bootloader:
            bios: {}            # or efi: {secureBoot: false} for UEFI appliances
        devices:
          disks:
            - name: rootdisk
              disk:
                bus: virtio     # sata if the appliance has no VirtIO drivers
          interfaces:
            - name: default
              masquerade: {}
              model: virtio     # e1000e if the appliance has no VirtIO drivers
            - name: vlan100
              bridge: {}
              model: virtio
      networks:
        - name: default
          pod: {}
        - name: vlan100
          multus:
            networkName: vlan100
      volumes:
        - name: rootdisk
          persistentVolumeClaim:
            claimName: appliance-rootdisk
EOF

oc get vmi appliance -n poc-appliance -w    # Running; press Ctrl+C to stop
```

!!! tip "VirtIO drivers"

    Most Linux-based appliances include VirtIO drivers. An appliance built only for VMware may not, and fails to find its disk or network at boot. If it does, change the disk `bus` to `sata` and the interface `model` to `e1000e`, then restart it with `virtctl restart appliance -n poc-appliance`. These emulated devices are slower.

## 5. Configure the appliance

Open the appliance's console to follow its boot and run its setup wizard:

=== "VNC console"

    Most appliances show their setup screen on the graphical console. In the web console, go to **Virtualization** > **VirtualMachines**, click **appliance**, and open the **Console** tab. From the command line, `virtctl vnc appliance -n poc-appliance` opens a local VNC viewer, such as `remote-viewer`.

=== "Serial console"

    Appliances that log to the serial port show a login prompt here. Press `Ctrl+]` to leave.

    ```shell
    virtctl console appliance -n poc-appliance
    ```

On VMware, many appliances read their IP address and other settings from OVF properties that the vSphere deploy wizard asks for. OpenShift does not pass OVF properties to the VM, so enter those settings in the appliance's setup wizard or console instead. Give the second interface a free static address on VLAN 100.

If the appliance runs the QEMU guest agent, OpenShift shows its IP addresses:

```shell
oc get vmi appliance -n poc-appliance -o jsonpath='{range .status.interfaces[*]}{.name}{"\t"}{.ipAddress}{"\n"}{end}'
```

## 6. Publish the management interface

Reach the appliance on its VLAN 100 address, or publish its web interface through a route on the pod network. This example uses a passthrough route, so the browser sees the appliance's own HTTPS certificate:

```shell
oc create service clusterip appliance-ui --tcp=443:443 -n poc-appliance
oc set selector service/appliance-ui app=appliance -n poc-appliance
oc create route passthrough appliance-ui --service=appliance-ui -n poc-appliance
echo https://$(oc get route appliance-ui -n poc-appliance -o jsonpath='{.spec.host}')
```

Change port `443` to the appliance's management port. Open the URL in a browser and accept the appliance's certificate if it is self-signed.

## Clean up

```shell
oc delete project poc-appliance    # deletes the VM and its disk
```

## Troubleshooting

| Symptom                                               | Check                                                                                                                   |
| :---                                                  | :---                                                                                                                    |
| `virtctl image-upload` fails with a certificate error | Add `--insecure`, or trust the ingress CA on the installation host                                                      |
| `virtctl image-upload` fails with an image size error | `--size` is smaller than the virtual size. Delete the data volume and upload again with a larger size                   |
| The upload fails with an invalid image format         | The file is not QCOW2, raw, or ISO. Run `qemu-img info` on it and convert it                                            |
| The VM boots to `No bootable device`                  | The firmware is wrong. Switch between `bios: {}` and `efi: {secureBoot: false}`                                         |
| The appliance cannot find its root disk               | No VirtIO drivers. Change the disk `bus` to `sata`                                                                      |
| The appliance has no network                          | No VirtIO drivers, so change the interface `model` to `e1000e`. For `vlan100`, check the NAD and the bridge on the node |
| The route returns `503`                               | The service selects no pod, or the port is wrong. Run `oc get endpoints appliance-ui -n poc-appliance`                  |

## More information

- [Creating virtual machines](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/creating-virtual-machines) — uploading images with `virtctl` and the web console, importing from a web server or a container registry, and supported image formats.
- [Virtualization networking](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/virtualization/networking) — Linux bridge networks, exposing VMs with services, and the QEMU guest agent.
- [Planning a migration from OVA](https://docs.redhat.com/en/documentation/migration_toolkit_for_virtualization/5.0/html/planning_your_migration_to_red_hat_openshift_virtualization/assembly_planning-migration-ova_mtv) — the MTV OVA provider for OVAs exported from vSphere, with its NFS share requirements and web upload.
