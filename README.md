# OpenShift 5 documentation

Red Hat–branded documentation site for OpenShift 5, built with [Material for MkDocs](https://squidfunk.github.io/mkdocs-material).

## Local development

```shell
git clone https://github.com/openshift-ssa/openshift-poc.git
cd openshift-poc
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
mkdocs serve --livereload
```

Open http://localhost:8000.

## Layout

| Path                                  | Contents                                  |
| :---                                  | :---                                      |
| `mkdocs.yaml`                         | Site configuration and navigation         |
| `docs/index.md`                       | Home page                                 |
| `docs/prerequisites/`                 | Prerequisites section                     |
| `docs/installation/`                  | Installation section                      |
| `docs/configuration/`                 | Configuration section                     |
| `docs/operations/`                    | Operations section                        |
| `docs/workloads/`                     | Workloads section                         |
| `docs/assets/stylesheets/extra.css`   | Red Hat brand colors and typography       |
| `docs/assets/images/`                 | Logo and favicon                          |
| `.github/workflows/ci.yaml`           | Deploys to GitHub Pages on push to `main` |

To add a page, create a Markdown file in the matching section folder and add it under that section in `nav` in `mkdocs.yaml`.

## Deployment

Pushing to `main` runs `mkdocs gh-deploy`, which publishes the site to the `gh-pages` branch. In the repository settings, set GitHub Pages to deploy from the `gh-pages` branch.
