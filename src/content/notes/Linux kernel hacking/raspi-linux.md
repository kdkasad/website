---
title: Cross-compiling mainline Linux for the Raspberry Pi (aarch64)
description: How to cross-compile the mainline Linux kernel for the Raspberry Pi 3B+ from an x86_64 builder, and how to boot the mainline kernel on the Pi.
---

This is the process I used to cross-compile the mainline Linux kernel for a
Raspberry Pi 3B+ (aarch64) and subsequently boot it.
It's mostly intended for my future reference if I come back to this project,
but it may be useful to others as well.

The build machine is an x86_64 system, though this should work for other
platforms as well.

> [!NOTE]
> In the command listings below, the hostname `builder` is the x86_64 build
> machine, `pi` is the Pi, and `container` is the builder container on the build
> machine.

The Linux repository took ~8 GiB after building, and the container image takes
another ~1 GiB.

# 1. Check out sources

Clone the Linux sources using Git:

```console
builder:~$ git clone https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git
```

# 2. Create builder Podman container

I use the [Linux-optimized LLVM toolchain provided on kernel.org][kllvm] to
build the kernel, rather than the default GCC toolchain.

[kllvm]: https://kernel.org/pub/tools/llvm/

Instead of installing the LLVM toolchain and any libraries/dependencies needed
on the builder, I created a container image which contains them all, so it's
easier to remove once I'm done and also can be easily moved to other machines.

```dockerfile
FROM docker.io/library/debian:trixie AS llvm-installer
RUN apt-get update && apt-get install -y xz-utils && rm -rf /var/lib/apt/lists/*
ADD https://kernel.org/pub/tools/llvm/files/llvm-23.1.8-x86_64.tar.xz /tmp
RUN cd /tmp && tar -xJf llvm-23.1.8-x86_64.tar.xz
RUN mkdir -p /usr/local && mv -t /usr/local /tmp/llvm-23.1.8-x86_64/*

FROM docker.io/library/debian:trixie AS generic-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    libc6-dev libncurses-dev libssl-dev libgcc-14-dev libelf-dev \
    make bc flex bison pkgconf python3 xz-utils pahole kmod \
    perl-base rsync \
    libgcc-s1 libicu76 liblzma5 libstdc++6 \
    libxml2 libzstd1 zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY --from=llvm-installer /usr/local /usr/local
COPY --from=clangd-installer /usr/local /usr/local
ENV LLVM=1
WORKDIR /src

FROM generic-builder
ENV ARCH=arm64
```

```console
builder:~$ podman build -t linux-aarch64-builder .
```

# 3. Copy kernel config from running Pi

```console
pi:~$ cat /boot/config-$(uname -r)
```

Copy the output to `~/linux/.config` on the builder.

Update the configuration to use the default for new settings which are not
included in the Pi's config.

```console
builder:~/linux$ make olddefconfig
```

Set a custom version suffix. Update this when you make changes to the kernel
so you can differentiate between your installed versions.

```console
builder:~/linux$ ./scripts/config --set-str LOCALVERSION "-kk1"
```

# 4. Modifying devicetree definitions

You'll need to modify `arch/arm64/boot/dts/broadcom/bcm2837-rpi-3-b-plus.dts` to
include any devicetree modifications that you'd normally enable using
`dtoverlay` in the Pi's `/boot/firmware/config.txt`.

In my case, I added the following to enable the auxiliary SPI controller.
See <https://github.com/raspberrypi/linux/blob/rpi-6.18.y/arch/arm/boot/dts/overlays/spi1-1cs-overlay.dts>.

```c
#include <dt-bindings/gpio/gpio.h>
#include <dt-bindings/pinctrl/bcm2835.h>

/ {
        aliases {
                spi1 = &spi1;
        };
};

&gpio {
        test_spi1_pins: test-spi1-pins {
                brcm,pins = <19 20 21>;
                brcm,function = <BCM2835_FSEL_ALT4>;
        };

        test_spi1_cs_pins: test-spi1-cs-pins {
                brcm,pins = <18>;
                brcm,function = <BCM2835_FSEL_GPIO_OUT>;
        };
};

&aux {
        status = "okay";
};

&spi1 {
        status = "okay";
        pinctrl-names = "default";
        pinctrl-0 = <&test_spi1_pins &test_spi1_cs_pins>;
        cs-gpios = <&gpio 18 GPIO_ACTIVE_LOW>;
};
```

# 5. Build

```console
builder:~/linux$ podman run --rm -it --userns=keep-id --hostname container -v "$(pwd)":/src localhost/linux-aarch64-builder bash
container:/src$ make -j $(($(nproc) * 3 / 2)) Image.gz modules broadcom/bcm2837-rpi-3-b-plus.dtb
```

The targets of the `make` command are:

- `Image.gz` - the compressed kernel image
- `modules` - kernel modules
- `broadcom/bcm2837-rpi-3-b-plus.dtb` - the compiled devicetree definition for our Pi

# 6. Copy the built kernel artifacts to the Pi

Create `make-bundle.sh`, which creates a tarball containing the artifacts.

```bash
#!/usr/bin/env bash

set -e -u -o pipefail -x

release="$(make -s kernelrelease)"
tmpdir="$(mktemp -d)"
trap "rm -rf $tmpdir" EXIT INT TERM
mkdir "$tmpdir/boot" "$tmpdir/root"

make INSTALL_MOD_PATH="$tmpdir/root" DEPMOD=true modules_install

cp arch/arm64/boot/Image.gz "$tmpdir/boot/"
cp arch/arm64/boot/dts/broadcom/bcm2837-rpi-3-b-plus.dtb "$tmpdir/boot/"
cp .config "$tmpdir/config"
cp System.map "$tmpdir/System.map"
printf '%s\n' "$release" > "$tmpdir/kernel-release"
git rev-parse HEAD > "$tmpdir/source-commit"

tar -C "$tmpdir" --zstd -cf "bundle-$release.tar.zst" .
```

Run `make-bundle.sh` inside the container.
Then copy `bundle-<version>.tar.zst` to the Pi.

# 7. Install the kernel on the Pi

Create `install-bundle.sh` on the Pi.

```bash
#!/usr/bin/env bash

set -e -u -o pipefail -x

if [ -z "${1:-}" ]
then
    echo "Usage: $0 <bundle>" >&2
    exit 1
fi
bundle="$1"

tmpdir="$(mktemp -d)"
trap "rm -rf $tmpdir" EXIT INT TERM
tar -C "$tmpdir" -xf "$bundle"
pushd "$tmpdir"
release=$(cat kernel-release)

sudo install -d -m 0755 /lib/modules
sudo cp -a root/lib/modules/$release -t /lib/modules
sudo cp config /boot/config-$release
sudo cp System.map /boot/System.map-$release
sudo depmod -a $release

if [ -e "/boot/initrd.img-$release" ]; then
    sudo update-initramfs -u -k "$release"
else
    sudo update-initramfs -c -k "$release"
fi

sudo mkdir -p /boot/firmware/mainline
sudo cp boot/Image.gz /boot/firmware/mainline/
sudo cp boot/bcm2837-rpi-3-b-plus.dtb /boot/firmware/mainline/
sudo cp "/boot/initrd.img-$release" /boot/firmware/mainline/initramfs
sudo cp /boot/firmware/cmdline.txt /boot/firmware/mainline/cmdline.txt
sudo cp kernel-release source-commit /boot/firmware/mainline/

popd
```

Run `install-bundle.sh bundle-<version>.tar.zst`.
This will:

- install our kernel modules into `/lib/modules`;
- install our kernel, config, and System.map into `/boot`;
- create or update the initramfs image for our kernel;
- create `/boot/firmware/mainline` and copy in the files needed by the firmware
  to boot.

# 8. Create firmware `config.txt` for mainline kernel

The default Raspberry Pi kernel (from <https://github.com/raspberrypi/linux>)
has many devicetree overlays to enable/disable certain hardware functionality.
Our mainline kernel doesn't have that, so we need to make sure we don't try to
activate any overlays in our `/boot/firmware/config.txt`.
If we do, it'll try to mix the overlay with our base tree, both of which are
from different kernel trees, which would be bad.

If there are overlays you need/use, modify your base devicetree to include the
tweaks in [step 4](#4-modifying-devicetree-definitions).

First, back up `/boot/firmware/config.txt`:

```console
pi:~$ sudo cp /boot/firmware/config.txt{,.bak}
```

Then overwrite `/boot/firmware/config.txt` with the following:

```ini
[all]
arm_64bit=1
enable_uart=1

camera_auto_detect=0
display_auto_detect=0

disable_fw_kms_setup=1
disable_overscan=1

kernel=/mainline/Image.gz
device_tree=/mainline/bcm2837-rpi-3-b-plus.dtb
cmdline=/mainline/cmdline.txt

auto_initramfs=0
initramfs /mainline/initramfs followkernel
```

This is based on the `config.txt` I was using previously with the default
kernel. I recommend asking an LLM to take your `config.txt` and make it suitable
for the mainline kernel. Give it these notes as reference so it knows what paths
to use.

# 9. Reboot!

🥳
