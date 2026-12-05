"""Images for TypeScript services."""

load("@aspect_rules_js//js:defs.bzl", "js_image_layer")
load("@rules_oci//oci:defs.bzl", "oci_image", "oci_load", "oci_push")

def node_image(name, binary, exposed_ports = []):
    """Packages a js_binary as a linux/amd64 image on node:24-slim, plus :load and :push.

    The image is published as ghcr.io/tadoku/tadoku/<binary name>, so name the
    binary after the service. List :load and :push in //:load_images and
    //:push_images.
    """
    label = native.package_relative_label(binary)
    repository = "ghcr.io/tadoku/tadoku/" + label.name

    js_image_layer(
        name = name + "_layers",
        binary = binary,
        platform = "@rules_go//go/toolchain:linux_amd64",
        root = "/app",
    )

    # js_binary's launcher needs bash and libc, so the base is slim Debian rather than distroless.
    launcher = "/app/%s/%s" % (label.package, label.name)
    oci_image(
        name = name,
        base = "@node_24_slim_linux_amd64",
        entrypoint = [launcher],
        exposed_ports = exposed_ports,
        tars = [":" + name + "_layers"],
        user = "node",
        workdir = launcher + ".runfiles/_main",
    )

    oci_load(
        name = "load",
        image = ":" + name,
        repo_tags = [
            repository + ":latest",
            "bazel/%s:latest" % label.package,
        ],
        visibility = ["//visibility:public"],
    )

    oci_push(
        name = "push",
        image = ":" + name,
        remote_tags = [
            "latest",
            "prod",
        ],
        repository = repository,
        visibility = ["//visibility:public"],
    )
