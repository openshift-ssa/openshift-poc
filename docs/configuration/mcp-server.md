# OpenShift MCP server

!!! warning "Get approval before you connect a hosted LLM"

    Tool results, such as pod names, logs, events, and resource YAML, go to the LLM provider as part of the conversation. Confirm that your organization allows cluster data to go to that provider, and use the enterprise account that your organization has approved, not a personal one.

!!! tip "Strongly recommended: approved assistants on the installation host, in the POC directory"

    Run AI assistants only on the [installation host](../prerequisites/installation-host.md), use only assistants and LLMs that your organization has approved, and start them from the POC directory, `~/poc`:

    - **One setup for the team.** Everyone uses the same tools and MCP configuration. Add MCP servers with the project scope, which writes the configuration into `~/poc`, where Git tracks it with the install files. Keep tokens out of these files.
    - **Limited reach.** The assistant works only with the POC files in its working directory, not the documents, keys, and credentials on your laptop.
    - **Ready to use.** The host already has `oc`, the cluster `kubeconfig`, network access to the cluster, and trust for its certificates.
    - **Easy to clean up.** When the POC ends, removing the directory, or the host, removes the assistant's configuration with it.

    The installation host is a RHEL Workstation, so MCP logins open in its browser like on any desktop. Work on it directly, or from your laptop through VS Code Remote - SSH.

OpenShift {{ ocp_version }} includes the MCP server for Red Hat OpenShift, which is generally available. It lets an AI assistant, such as Claude, Microsoft Copilot, Codex, Gemini, or Grok, read and act on the cluster through the Model Context Protocol (MCP): list pods, read logs and events, and diagnose problems from a prompt such as "Why does this pod keep restarting?". This page shows how to run the server and connect the assistants your organization already uses. To give the same assistants access to Red Hat product documentation instead, see [Red Hat documentation MCP server](../red-hat-docs-mcp.md).

## How it fits together

```mermaid
flowchart LR
    client["AI assistant<br/>on the installation host"] -- "HTTPS, OAuth token" --> gw["MCP gateway<br/>(Connectivity Link)"]
    gw --> server["MCP server for<br/>Red Hat OpenShift"]
    server -- "your identity" --> api["OpenShift API"]
    client -- "prompts and tool results" --> llm["LLM provider"]
    idp["Identity provider<br/>(Keycloak or Entra ID)"] -. "login" .- client
```

| Component                        | Role                                                                                                                      |
| :---                             | :---                                                                                                                      |
| MCP server for Red Hat OpenShift | Runs in the cluster and turns tool calls, such as `pods_list` or `pods_log`, into OpenShift API requests                  |
| MCP gateway                      | Part of Red Hat Connectivity Link. One entry point for all MCP servers, with OAuth login, tool filtering, and rate limits |
| MCP Lifecycle Operator           | Deploys and updates the MCP server from the `MCPServer` resource. Comes with Red Hat OpenShift AI                         |
| Identity provider                | Red Hat build of Keycloak or Microsoft Entra ID. Users log in once, and the server calls the API as that user             |
| AI assistant                     | The MCP client, such as Claude Code, GitHub Copilot, Codex, Gemini CLI, or Grok Build, and the LLM behind it              |

The server acts as the logged-in user by default, so each user can do only what their OpenShift roles allow. Every request shows in the API audit log with an MCP user agent.

## Choose a client

Where the client connects from decides whether it can reach the cluster:

| Client type                                                                 | Connects from                          | Works with a private cluster | Examples                                                                                                                  |
| :---                                                                        | :---                                   | :---:                        | :---                                                                                                                      |
| Command-line and IDE assistants                                             | The installation host or your computer | Yes                          | Claude Code, GitHub Copilot in VS Code and the CLI, Codex CLI, Gemini CLI, Grok Build, Cursor                             |
| Web, desktop, and mobile app connectors, and LLM APIs with remote MCP tools | The provider's cloud                   | No                           | Claude custom connectors, Microsoft 365 Copilot and Copilot Studio, ChatGPT connectors, grok.com connectors, the Grok API |

Cloud connectors need the gateway on the public internet on port 443, which is rarely acceptable for a POC. Use a command-line or IDE assistant. Claude custom connectors connect from Anthropic's cloud even in Claude Desktop.

## Before you start

- Your organization has approved the LLM provider and the assistant, as in the warning above.
- You are logged in to the web console and with `oc` as a user with the `cluster-admin` role.
- For per-user login: a Red Hat build of Keycloak or Microsoft Entra ID tenant, and the cluster configured to trust it as an external OIDC provider. This is direct authentication, not the OAuth identity provider on the [Identity](identity.md) page; with the OAuth server, configure token exchange as described in the MCP server chapter. Without one, you can test with your own OpenShift token, as shown in step 3.
- The installation host reaches the cluster's `*.apps` routes on port 443 and trusts the ingress certificate. If you replaced it as on the [Certificate management](cert-manager.md) page, distribute that CA.

## 1. Deploy the MCP server and gateway

Install the Operators in the web console from **Ecosystem** > **Software Catalog**, as on the other Configuration pages. Follow the linked Red Hat procedures for each step:

1. **MCP gateway:** install the Red Hat Connectivity Link Operator and the MCP gateway. See [Install the MCP gateway](https://docs.redhat.com/en/documentation/red_hat_connectivity_link/1.4/html/install_the_mcp_gateway/index).
2. **MCP Lifecycle Operator:** install Red Hat OpenShift AI and enable MCP server lifecycle management. The OpenShift 5.0 docs require the **beta** channel and version **3.6.0-ae.2** for this step. See [Enable MCP server lifecycle management](https://docs.redhat.com/en/documentation/red_hat_openshift_ai_self-managed/3.5/html/working_with_the_mcp_catalog/enabling-mcp-lifecycle-management).
3. **MCP server:** deploy **MCP server for Red Hat OpenShift** from the MCP Catalog in OpenShift AI. Deploy it into a project named `openshift-mcp-server`; the rest of this page uses that name. See [Deploy MCP servers from the MCP Catalog](https://docs.redhat.com/en/documentation/red_hat_openshift_ai_self-managed/3.5/html/working_with_the_mcp_catalog/deploying-and-managing-mcp-servers#deploying-mcp-servers-from-the-mcp-catalog_deploying-mcp-servers).
4. **Register the server with the gateway:** create the `HTTPRoute` and the `MCPServerRegistration`, as in [Configure the MCP gateway](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/ai_applications/mcp-server).
5. **Login:** set up gateway authentication and authorization with your identity provider, as in the same chapter.

!!! warning "The MCP Lifecycle Operator is a Technology Preview"

    The MCP server is generally available, but the Operator that deploys it is a Technology Preview and needs an early release of OpenShift AI. Use it on the POC cluster only.

Start read-only, and keep secrets out of the conversation. Edit the server's configuration with `oc edit configmap openshift-mcp-server -n openshift-mcp-server`, and add to its `config.toml`:

```toml
read_only = true    # no create, update, or delete tools

[[denied_resources]]
group = ""
version = "v1"
kind = "Secret"
```

Both settings are reloadable. Send the server pod a reload signal, then check that the registration is ready and lists tools:

```shell
POD=$(oc get pods -n openshift-mcp-server -o name | head -1)
oc exec -n openshift-mcp-server ${POD} -- kill -HUP 1
oc logs -n openshift-mcp-server ${POD} | tail    # the effective configuration, with read_only
oc get mcpsr -A                                  # READY True, TOOLS greater than 0
```

When the team is comfortable, replace `read_only` with `disable_destructive = true` to allow changes but no deletes.

## 2. Find the endpoint

The clients connect to the gateway host name you chose when you installed the gateway, with the `/mcp` path. Find it in the server's `HTTPRoute`, and save the URL for the commands below:

```shell
oc get httproute -n openshift-mcp-server -o jsonpath='{.items[*].spec.hostnames}{"\n"}'
export MCP_URL=https://mcp-gateway.apps.poc.ocp.example.com/mcp
```

## 3. Connect your assistant

With gateway login configured, give the client only the URL. The client finds the identity provider from the gateway, opens a browser to log in, and refreshes the token itself.

!!! info "Testing before you have an identity provider"

    The server passes the caller's token to the OpenShift API by default, so you can send your own OpenShift token as a bearer token. It expires with your `oc login` session, typically after 24 hours:

    ```shell
    export OPENSHIFT_MCP_TOKEN=$(oc whoami -t)
    ```

    Each tab shows where the token goes. Remove it once gateway login works: a client that sends a token does not fall back to the browser login.

=== "Claude Code"

    ```shell
    cd ~/poc
    claude mcp add --transport http --scope project openshift ${MCP_URL}
    claude mcp login openshift
    ```

    The project scope writes `~/poc/.mcp.json`. Claude Code asks you to approve the server the first time you start it in `~/poc`:

    ```json
    {
      "mcpServers": {
        "openshift": {
          "type": "http",
          "url": "https://mcp-gateway.apps.poc.ocp.example.com/mcp"
        }
      }
    }
    ```

    To test with your own token, add `--header "Authorization: Bearer ${OPENSHIFT_MCP_TOKEN}"` to the command. Claude Code is a Node.js application: if it does not trust the ingress CA, set `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`.

=== "Microsoft Copilot"

    Use GitHub Copilot, in VS Code or on the command line. Your organization's Copilot policy must allow MCP servers.

    **GitHub Copilot in VS Code:** open `~/poc` in VS Code on the installation host. In the Command Palette, run **MCP: Add Server**, select **HTTP**, and enter the URL from step 2. Name the server `openshift`, save it in the workspace configuration, and log in when GitHub Copilot asks. Then select **Agent** mode in Copilot Chat.

    **GitHub Copilot CLI:** the CLI reads the project's `.mcp.json`, so a server you added for Claude Code in `~/poc` is already there. Otherwise, add it and check it:

    ```shell
    cd ~/poc
    copilot mcp add --transport http openshift ${MCP_URL}
    copilot mcp list
    ```

    `copilot mcp add` writes the user configuration, `~/.copilot/mcp-config.json`. To test with your own token, add `--header "Authorization: Bearer ${OPENSHIFT_MCP_TOKEN}"`.

    Microsoft 365 Copilot and Copilot Studio agents connect to MCP servers from Microsoft's cloud, so they cannot reach a private cluster.

=== "Codex"

    Add the server to `~/poc/.codex/config.toml`, then log in. Codex reads project configuration only after you trust the project, so start Codex in `~/poc` once and trust it:

    ```toml
    [mcp_servers.openshift]
    url = "https://mcp-gateway.apps.poc.ocp.example.com/mcp"
    default_tools_approval_mode = "prompt"
    ```

    ```shell
    cd ~/poc
    codex mcp login openshift
    codex mcp list
    ```

    To test with your own token, add `bearer_token_env_var = "OPENSHIFT_MCP_TOKEN"` to the server entry.

=== "Gemini CLI"

    ```shell
    cd ~/poc
    gemini mcp add --transport http --scope project openshift ${MCP_URL}
    ```

    The entry goes into `~/poc/.gemini/settings.json`. Leave `trust` set to `false`, so Gemini asks before each tool call:

    ```json
    {
      "mcpServers": {
        "openshift": {
          "httpUrl": "https://mcp-gateway.apps.poc.ocp.example.com/mcp",
          "trust": false
        }
      }
    }
    ```

    To test with your own token, add `--header "Authorization: Bearer ${OPENSHIFT_MCP_TOKEN}"` to the command. Gemini CLI is a Node.js application: if it does not trust the ingress CA, set `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`.

=== "Grok Build"

    ```shell
    cd ~/poc
    grok mcp add --transport http --scope project openshift ${MCP_URL}
    grok mcp doctor openshift
    ```

    The entry goes into `~/poc/.grok/config.toml`. The browser login starts on first use:

    ```toml
    [mcp_servers.openshift]
    url = "https://mcp-gateway.apps.poc.ocp.example.com/mcp"
    ```

    To test with your own token, add `headers = { "Authorization" = "Bearer ${OPENSHIFT_MCP_TOKEN}" }` to the entry. The Grok API and grok.com connectors call MCP servers from xAI's cloud, so they cannot reach a private cluster.

=== "Cursor"

    Open `~/poc` in Cursor on the installation host, and add the server to `~/poc/.cursor/mcp.json`:

    ```json
    {
      "mcpServers": {
        "openshift": {
          "url": "https://mcp-gateway.apps.poc.ocp.example.com/mcp"
        }
      }
    }
    ```

    If the server needs a login, Cursor shows it in its MCP settings.

=== "Other clients"

    Any client that supports MCP over streamable HTTP works. Give it the URL from step 2. If it supports OAuth for MCP servers, it logs in through the gateway; if not, configure an `Authorization: Bearer` header. Clients that support only local servers over stdio, or older SSE-only clients, need a local bridge and are not covered here.

## 4. Try it

Start a new conversation, confirm that the assistant lists the `openshift` tools, and try prompts such as these:

| Prompt                                                                   | What it shows                                     |
| :---                                                                     | :---                                              |
| Which pods in the cluster are not running or keep restarting, and why?   | Cluster-wide triage from pods, events, and logs   |
| Summarize the warning events in the `poc-web` project from the last hour | Reading events and filtering by project           |
| Is any node under memory or disk pressure?                               | Node conditions and resource usage                |
| Why is the `petclinic` deployment in `poc-petclinic` not ready?          | Following a problem from deployment to pod to log |
| List the cluster Operators that are degraded or progressing              | Platform health                                   |

Ask the assistant to show the commands or resources it used, and check its answers against `oc` before you act on them.

## Keep it safe

- **Approve every write.** Keep the client's tool approval prompts on, and do not use options that skip them, such as Gemini CLI `trust: true`.
- **Least privilege.** The server can do only what the user's roles allow. Give POC users the `view` role for exploration, and grant more only where needed.
- **Narrow the tools.** In `config.toml`, `enabled_tools` and `disabled_tools` limit the tools the assistant sees, and `denied_resources` hides resource types such as secrets and config maps.

Turn off access immediately with any of these:

```shell
oc delete mcpsr <registration_name> -n openshift-mcp-server    # remove the server from the gateway
oc delete mcpserver --all --all-namespaces                     # remove the MCP server
```

## Troubleshooting

| Symptom                                                                                 | Check                                                                                                                          |
| :---                                                                                    | :---                                                                                                                           |
| The client cannot connect, or reports a certificate error                               | The computer cannot reach the `*.apps` route, or does not trust the ingress CA. Test with `curl -v ${MCP_URL}`                 |
| The client connects but shows no tools                                                  | The registration is not ready. Run `oc describe mcpsr -n openshift-mcp-server` and check the `mcp-gateway` logs                |
| The browser login does not start                                                        | The client sends an `Authorization` header, which turns off the OAuth flow. Remove the header, or check gateway authentication |
| `401` or `403` on every tool call                                                       | The token expired, or the user has no role for that resource. Log in again, and check with `oc auth can-i`                     |
| The assistant says it cannot create or delete anything                                  | `read_only` is `true` in `config.toml`. That is the recommended starting point                                                 |
| A Claude, Microsoft 365 Copilot, ChatGPT, or grok.com connector cannot reach the server | Cloud connectors connect from the provider's cloud, not your computer. Use a command-line or IDE assistant                     |

## More information

- [MCP server for Red Hat OpenShift](https://docs.redhat.com/en/documentation/openshift_container_platform/{{ ocp_version }}/html/ai_applications/mcp-server) — AI safety guidance, the full install procedure, gateway login, RBAC, toolsets, and the `config.toml` reference.
- [Install the MCP gateway](https://docs.redhat.com/en/documentation/red_hat_connectivity_link/1.4/html/install_the_mcp_gateway/index) — installing the Connectivity Link MCP gateway that fronts the MCP server.
- [Working with the MCP Catalog](https://docs.redhat.com/en/documentation/red_hat_openshift_ai_self-managed/3.5/html/working_with_the_mcp_catalog/enabling-mcp-lifecycle-management) — enabling the MCP Lifecycle Operator and deploying servers from the catalog in OpenShift AI.
- [Claude Code: MCP](https://code.claude.com/docs/en/mcp) — adding remote servers, scopes, `.mcp.json`, and OAuth login.
- [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) — why connectors in the Claude apps need a publicly reachable server.
- [GitHub Copilot CLI: MCP servers](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers) — `copilot mcp add`, `mcp-config.json`, and project `.mcp.json` files.
- [Copilot Studio: connect to an MCP server](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent) — how Copilot Studio agents reach remote MCP servers from Microsoft's cloud.
- [Codex: MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) — `config.toml` server settings, bearer tokens, and `codex mcp login`.
- [Gemini CLI: MCP servers](https://geminicli.com/docs/tools/mcp-server/) — `settings.json` fields, `gemini mcp add`, and tool trust.
- [Grok Build: MCP servers](https://docs.grok.com/build/features/mcp-servers) — `grok mcp add`, `config.toml` settings, and `grok mcp doctor`.
- [Grok API: remote MCP tools](https://docs.x.ai/developers/tools/remote-mcp) — how the Grok API calls MCP servers from xAI's cloud.
