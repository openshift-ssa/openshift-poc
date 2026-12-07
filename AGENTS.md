# Project rules

Rules for anyone working on this repository, human or AI assistant. This file is the single source of truth; tool-specific files such as `CLAUDE.md` only point here. Keep it tool-agnostic: do not add rules that depend on a specific LLM, editor, or assistant feature.

## Respect manual edits

- Never undo, reword, or "fix" a change a human made to a file unless they explicitly ask you to revert it. Human edits take precedence over every other rule in this file, including style and branding rules.
- Re-read a file immediately before editing it, and change only the lines the request is about. Do not rewrite whole files or tables when a targeted edit will do.
- If a human edit seems to conflict with a rule, leave the edit in place and point out the conflict instead of changing it.

## Project

Documentation site for Red Hat OpenShift 5, built with [Material for MkDocs](https://squidfunk.github.io/mkdocs-material) and published to GitHub Pages.

The proof of concept (POC) scope:

- **Cluster:** one OpenShift Container Platform 5.0 cluster with exactly three control plane nodes and three worker nodes.
- **Install methods:** the Assisted Installer and the Agent-based Installer only. Do not document installer-provisioned (IPI) or user-provisioned (UPI) installs, or anything that applies only to them, such as a separate bootstrap machine.
- **Sources:** base technical content on the official Red Hat documentation for OpenShift 5.0 and the Assisted Installer, and link to the pages you used.

The site has five top-level sections, each a folder under `docs/` with an `index.md` landing page:

| Section       | Folder                | Covers                                                       |
| :---          | :---                  | :---                                                         |
| Prerequisites | `docs/prerequisites/` | Requirements to meet before installing                       |
| Installation  | `docs/installation/`  | Install methods and cluster deployment                       |
| Configuration | `docs/configuration/` | Post-install identity, networking, storage, and security     |
| Operations    | `docs/operations/`    | Day-2 monitoring, logging, backup, upgrades, troubleshooting |
| Workloads     | `docs/workloads/`     | Deploying and managing applications                          |

## Local development

```shell
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
mkdocs serve --livereload
```

Site: http://localhost:8000/openshift-poc/

Before committing, run `mkdocs build --strict` and fix every warning.

## Site conventions

- The config file is `mkdocs.yaml`, never `mkdocs.yml`.
- Record every Python dependency in `requirements.txt`. Do not install packages ad hoc.
- Put images, stylesheets, and JavaScript under `docs/assets/`. Everything else under `docs/` is content.
- Downloadable files, such as Word worksheets, are static files stored next to the page that links to them. Do not generate them with scripts.
- Every mention of the prerequisites worksheet links to the Word file, `docs/prerequisites/prerequisites.docx`.
- When you add a page, add it to `nav` in `mkdocs.yaml` under its section.
- Write the OpenShift version as `{{ ocp_version }}` (major and minor, such as `5.0`, set in `mkdocs.yaml`), never as a literal. Never name a specific patch release; write `{{ ocp_version }}.x` instead. Other products, such as ODF and MTV, keep their own literal versions. Wrap code that uses `{{ }}` itself, such as `oc` Go templates, in `{% raw %}` and `{% endraw %}`.
- Prefer Markdown extensions and Material features (admonitions, content tabs, details, code annotations, Mermaid diagrams, grid cards) over custom HTML, CSS, or JavaScript.
- Links to other sites open in a new tab automatically through `docs/assets/javascripts/external-links.js`. Write them as plain Markdown links; do not add `target` attributes.
- Keep `README.md` up to date when setup, layout, or deployment changes.
- Pushing to `main` deploys the site via `.github/workflows/ci.yaml`.

## Red Hat branding

Everything on this site uses Red Hat branding, following the [Red Hat brand standards](https://www.redhat.com/en/about/brand/standards). Brand styling lives in `docs/assets/stylesheets/extra.css`.

- **Colors:** use only the Red Hat core palette. Red Hat red (`#ee0000`) is an accent, used in small doses, never as a large fill.
- **Red is not an error color.** Use danger orange (`#f0561d`) for errors and destructive actions.
- **Links:** interaction blue (`#0066cc` on light, `#92c5f9` on dark), underlined.
- **Fonts:** Red Hat Display for headings, Red Hat Text for body, Red Hat Mono for code.
- **Sentence case** for all headings, titles, and nav labels. Capitalize only proper nouns and product names.
- **Emphasis:** bold only. No italics, underline, or all caps for emphasis.
- Write "and" rather than `&` or `+`.
- Meet WCAG AA contrast, and never rely on color alone to convey meaning.

## Writing Markdown

- This is a site to support POCs, not full documentation. Aim for moderate detail, about 5 on a 1–10 verbosity scale: a short intro sentence or two, tables, bullets with a sentence of context where it helps the reader decide or act, and the commands needed. No long explanations or background theory.
- Give each "More information" link a short description of what the reader will find there.
- Write direct instructions to the reader ("Create these records", "Open these ports"). Do not refer to "the customer" or other third parties.
- Do not repeat the official Red Hat documentation. Link to it under a "More information" heading at the end of the page.
- Lead each page with what the reader needs, then commands, then links.
- Prerequisites pages cover only what to gather, decide, or request. Put install procedures and configuration examples, such as `agent-config.yaml` snippets, in the Installation section.
- Install Operators after the cluster is installed, never during the install (for example, do not select Operators or bundles in the Assisted Installer).
- Install Operators through the web console (**Ecosystem** > **Software Catalog**), including creating the Operator's instance. Do not give CLI steps for Operator installs. Use `oc` for verification and for configuration after the install.
- Keep pages short: put rarely needed detail in admonitions (`!!!`), never collapsible ones (`???`), and group parallel topics in content tabs.
- Tables: align the pipes in the raw file, use exactly three dashes in separator cells, and always include an alignment colon (`:---`, `:---:`, or `---:`).
- Use the OpenShift GUI as much as possible to assist in the steps. 
