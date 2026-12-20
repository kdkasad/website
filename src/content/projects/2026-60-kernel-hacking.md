---
title: Linux kernel hacking
tagline: Writing drivers for Raspberry Pi and PROXmobil3
year: 2026
image:
    file: ./images/linux-ph-logo.jpeg
    caption: A Raspberry Pi booting a custom Linux kernel which displays the Purdue Hackers logo during boot.

# githubId: kdkasad/egrass-bot

devicons:
    - linux
    - raspberrypi
    - c
---

I landed [my first Linux kernel contribution][spi-patch], which adds support for
a feature on the Raspberry Pi's auxiliary SPI controller that I noticed the
hardware supports but the driver doesn't.

I also ordered a [PROXmobil3] and plan to write drivers for some of its
components (e.g. expose the PIC32's hardware watchdog as a `/dev/watchdog*`
device rather than controlling it over the serial port from userspace).

I may also write a `pn533_spi` module, which enables the use of PN53x NFC
controllers connected over SPI.

Along the way I did some other silly things like replacing the boot logo on one
of [Purdue Hackers'][ph] devices with the Purdue Hackers logo.

[spi-patch]: https://lore.kernel.org/all/20261213103338.381649-1-kian@kasad.com/t/
[PROXmobil3]: https://kevin.wallace.seattle.wa.us/pm3/
[ph]: https://purduehackers.com
