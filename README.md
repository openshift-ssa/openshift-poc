# OpenShift POC documentation

Red Hat–branded site supporting OpenShift 5 proofs of concept (POCs), built with [Material for MkDocs](https://squidfunk.github.io/mkdocs-material).

## Local development

```shell
git clone https://github.com/openshift-ssa/openshift-poc.git
cd openshift-poc
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
mkdocs serve --livereload
```

Open http://localhost:8000/openshift-poc/.

## Layout

| Path                                | Contents                                   |
| :---                                | :---                                       |
| `mkdocs.yaml`                       | Site configuration and navigation          |
| `requirements.txt`                  | Python dependencies for MkDocs             |
| `AGENTS.md`                         | Project rules for people and AI assistants |
| `CLAUDE.md`                         | Points Claude Code at `AGENTS.md`          |
| `docs/index.md`                     | Home page                                  |
| `docs/prerequisites/`               | Prerequisites section                      |
| `docs/installation/`                | Installation section                       |
| `docs/configuration/`               | Configuration section                      |
| `docs/operations/`                  | Operations section                         |
| `docs/workloads/`                   | Workloads section                          |
| `docs/red-hat-docs-mcp.md`          | Red Hat documentation MCP server           |
| `docs/assets/stylesheets/extra.css` | Red Hat brand colors and typography        |
| `docs/assets/javascripts/`          | Opens links to other sites in a new tab    |
| `docs/assets/images/`               | Logo and favicon                           |
| `.github/workflows/ci.yaml`         | Deploys to GitHub Pages on push to `main`  |

To add a page, create a Markdown file in the matching section folder and add it under that section in `nav` in `mkdocs.yaml`.

## OpenShift version

The OpenShift major and minor version, such as `5.0`, is set once as `ocp_version` under `extra` in `mkdocs.yaml`. Pages use it as `{{ ocp_version }}` in text, doc URLs, and update channels, through the [mkdocs-macros](https://mkdocs-macros-plugin.readthedocs.io/) plugin. Patch releases are written as `{{ ocp_version }}.x`, never as a specific number. To move the site to a new release, change that one value.

Code that uses `{{ }}` itself, such as `oc` Go templates, must be wrapped in `{% raw %}` and `{% endraw %}`, or the build fails.

## Worksheets

`docs/prerequisites/prerequisites.docx` is a static Word file that covers every page in the Prerequisites section. When you change a prerequisites page, edit the worksheet in Word to match.

## Project rules

Writing, branding, and site conventions are in [`AGENTS.md`](AGENTS.md). It applies to everyone, whichever editor or AI assistant they use.

## Deployment

Pushing to `main` runs `mkdocs gh-deploy`, which publishes the site to the `gh-pages` branch. In the repository settings, set GitHub Pages to deploy from the `gh-pages` branch.
