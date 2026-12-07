---
hide:
  - navigation
---

# Red Hat documentation MCP

The MCP server for Red Hat Documentation gives your AI assistant trusted access to Red Hat product documentation. The assistant searches the docs and reads full pages as Markdown, so its answers about OpenShift and other Red Hat products cite current, official content instead of whatever the model remembers. Red Hat hosts the server; there is nothing to install in the cluster.

| Tool                 | What it does                                                        |
| :---                 | :---                                                                |
| `redhat_docs_search` | Searches supported Red Hat documentation and returns matching pages |
| `redhat_docs_fetch`  | Fetches a documentation page and converts it to Markdown            |

This server only reads public documentation. To let an assistant inspect your cluster, see [OpenShift MCP server](configuration/mcp-server.md). You can use both in the same assistant.

!!! tip "Strongly recommended: approved assistants on the installation host, in the POC directory"

    Run AI assistants only on the [installation host](prerequisites/installation-host.md), use only assistants and LLMs that your organization has approved, and start them from the POC directory, `~/poc`:

    - **One setup for the team.** Everyone uses the same tools and MCP configuration. Add MCP servers with the project scope, which writes the configuration into `~/poc`, where Git tracks it with the install files. Keep tokens out of these files.
    - **Limited reach.** The assistant works only with the POC files in its working directory, not the documents, keys, and credentials on your laptop.
    - **Ready to use.** The host already has `oc`, the cluster `kubeconfig`, network access to the cluster, and trust for its certificates.
    - **Easy to clean up.** When the POC ends, removing the directory, or the host, removes the assistant's configuration with it.

    The installation host is a RHEL Workstation, so MCP logins open in its browser like on any desktop. Work on it directly, or from your laptop through VS Code Remote - SSH.

## Before you start

- You have a Red Hat account. The first time the assistant uses the server, it opens a Red Hat single sign-on (SSO) page in your browser; after that, the login renews itself.
- Your computer reaches `docs-mcp.api.redhat.com`, `mcp-auth.api.redhat.com`, and `sso.redhat.com` on port 443.
- Your organization allows the assistant and its LLM provider. Search queries and the pages they return go to the provider as part of the conversation.

| Setting   | Value                                 |
| :---      | :---                                  |
| Name      | `red-hat-documentation`               |
| URL       | `https://docs-mcp.api.redhat.com/mcp` |
| Transport | Streamable HTTP                       |
| Login     | Red Hat SSO, through OAuth            |

## Connect your assistant

=== "Claude Code"

    ```shell
    cd ~/poc
    claude mcp add --transport http --scope project red-hat-documentation https://docs-mcp.api.redhat.com/mcp
    claude mcp list    # red-hat-documentation ... Needs authentication
    claude mcp login red-hat-documentation
    ```

    Log in with your Red Hat account in the browser that opens. Red Hat's procedure uses `--scope user`; the project scope keeps the entry in `~/poc/.mcp.json` with the rest of the POC.

=== "Microsoft Copilot"

    Use GitHub Copilot, in VS Code or on the command line. Your organization's Copilot policy must allow MCP servers.

    **GitHub Copilot in VS Code** needs VS Code 1.102 or later with GitHub Copilot Chat. Red Hat documents these steps:

    1. Open `~/poc` in VS Code on the installation host. In the Command Palette, run **MCP: Add Server**, and select **HTTP**.
    2. Enter `https://docs-mcp.api.redhat.com/mcp` as the URL and `red-hat-documentation` as the server ID.
    3. When asked for a configuration location, select the workspace. Close the configuration file that opens. When VS Code asks to authenticate to `mcp-auth.api.redhat.com`, click **Allow**, then **Open**, and log in with your Red Hat account.

    !!! info "Dynamic Client Registration not supported"

        If VS Code shows this dialog, click **Copy URIs & Proceed**, enter `mcp-client` as the client ID, and leave the client secret empty. Do not enter any other value: VS Code saves it, and the login then fails with "Client not found". To clear a wrong value, run **Authentication: Remove Dynamic Authentication Providers**, select `mcp-auth.api.redhat.com`, and restart the server.

    **GitHub Copilot CLI:** the CLI reads the project's `.mcp.json`, so a server you added for Claude Code in `~/poc` is already there. Otherwise, add it, and log in with your Red Hat account when asked:

    ```shell
    cd ~/poc
    copilot mcp add --transport http red-hat-documentation https://docs-mcp.api.redhat.com/mcp
    copilot mcp list
    ```

    Red Hat does not document the Copilot CLI, so check that the login completes before you rely on it.

=== "Codex"

    Add the server to `~/poc/.codex/config.toml`, and trust the project the first time you start Codex in `~/poc`. Codex needs the `scopes` line:

    ```toml
    [mcp_servers.red-hat-documentation]
    url = "https://docs-mcp.api.redhat.com/mcp"
    scopes = ["offline_access", "api.graphql"]
    ```

    Log in, then run `/mcp` in a Codex session to check the connection:

    ```shell
    cd ~/poc
    codex mcp login red-hat-documentation
    ```

    In Codex CLI 0.161.0 or later, you can also log in from a session with `/mcp login red-hat-documentation`.

=== "Grok Build"

    ```shell
    cd ~/poc
    grok mcp add --transport http --scope project red-hat-documentation https://docs-mcp.api.redhat.com/mcp
    grok mcp doctor red-hat-documentation
    ```

    The entry goes into `~/poc/.grok/config.toml`. The first time Grok uses the server, it opens the Red Hat SSO page in the browser; log in with your Red Hat account. Red Hat does not document Grok Build, so check that the login completes before you rely on it.

    ```toml
    [mcp_servers.red-hat-documentation]
    url = "https://docs-mcp.api.redhat.com/mcp"
    ```

=== "Cursor"

    1. Open `~/poc` in Cursor on the installation host.
    2. Go to **Cursor** > **Settings** > **Cursor Settings**, select **Tools & MCP**, and click **Add Custom MCP**.
    3. Add the server to the `mcp.json` file that opens, and close it:

        ```json
        {
          "mcpServers": {
            "red-hat-documentation": {
              "type": "streamable-http",
              "url": "https://docs-mcp.api.redhat.com/mcp"
            }
          }
        }
        ```

    4. Under **Installed MCP Servers**, check that the server is on and shows **2 tools enabled**.
    5. Open the AI pane, select **Agent**, and log in with your Red Hat account when asked.

=== "Other assistants"

    Red Hat documents Claude Code, Codex, Cursor, and VS Code. Most assistants that support MCP over streamable HTTP with OAuth add the server in an `mcp.json` file:

    ```json
    {
      "mcpServers": {
        "red-hat-documentation": {
          "type": "streamable-http",
          "url": "https://docs-mcp.api.redhat.com/mcp"
        }
      }
    }
    ```

    The same URL works with other command-line tools, such as Gemini CLI:

    ```shell
    cd ~/poc
    gemini mcp add --transport http --scope project red-hat-documentation https://docs-mcp.api.redhat.com/mcp
    ```

    Restart the assistant if needed, and log in with your Red Hat account when the browser opens.

## Try it

Ask questions that need current documentation, and ask the assistant to cite the pages it used:

| Prompt                                                                                       | What it shows                                     |
| :---                                                                                         | :---                                              |
| What are the minimum hardware requirements for an OpenShift {{ ocp_version }} control plane node?          | Search and a precise answer from the install docs |
| How do I configure a static IP address and a bond in `agent-config.yaml`? Cite the doc page. | Fetching a full page and quoting from it          |
| Which ports does the Agent-based Installer need between the nodes and the rendezvous host?   | Answers checked against the current release       |
| Compare Self Node Remediation and Fence Agents Remediation for OpenShift Virtualization      | Combining several pages into one answer           |

## Troubleshooting

| Symptom                                                  | Check                                                                                                                       |
| :---                                                     | :---                                                                                                                        |
| The server shows "Needs authentication"                  | Expected before the first login. Run `/mcp` in Claude Code, or `codex mcp login red-hat-documentation` in Codex             |
| The browser login does not open, or fails behind a proxy | Your computer cannot reach `mcp-auth.api.redhat.com` or `sso.redhat.com`. Check your proxy settings                         |
| VS Code shows "Client not found"                         | A wrong client ID is saved. Follow the **Dynamic Client Registration not supported** steps in the Microsoft Copilot tab     |
| The assistant answers without using the tools            | Ask it explicitly to search the Red Hat documentation, or check that both tools are enabled in the assistant's MCP settings |

## More information

- [Connect your AI-powered tools to Red Hat documentation](https://docs.redhat.com/en/documentation/mcp_server_for_red_hat_documentation/current/get_started-overview_mcp_server_for_red_hat_docs) — what the server does, its tools, and how it authenticates.
- [Configure MCP server for Red Hat Documentation for your IDE](https://docs.redhat.com/en/documentation/mcp_server_for_red_hat_documentation/current/get_started-configure_mcp_server_for_docs_in_your_ide) — the server name, URL, and generic `mcp.json` setup.
- [Configure it in Claude Code](https://docs.redhat.com/en/documentation/mcp_server_for_red_hat_documentation/current/get_started-configure_mcp_server_for_docs_in_claude_code) — the `claude mcp add` command and first login.
- [Configure it in Codex](https://docs.redhat.com/en/documentation/mcp_server_for_red_hat_documentation/current/get_started-configure_mcp_server_for_docs_in_codex) — the `config.toml` entry, scopes, and `codex mcp login`.
- [Configure it in Cursor](https://docs.redhat.com/en/documentation/mcp_server_for_red_hat_documentation/current/get_started-configure_mcp_server_for_docs_in_cursor) — adding the server in Cursor settings.
- [Configure it in VS Code](https://docs.redhat.com/en/documentation/mcp_server_for_red_hat_documentation/current/get_started-configure_mcp_server_for_docs_in_vs_code) — adding the server, the login prompts, and fixes for client registration errors.
- [GitHub Copilot CLI: MCP servers](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers) — `copilot mcp add`, `mcp-config.json`, and project `.mcp.json` files.
- [Grok Build: MCP servers](https://docs.grok.com/build/features/mcp-servers) — `grok mcp add`, `config.toml` settings, and `grok mcp doctor`.
