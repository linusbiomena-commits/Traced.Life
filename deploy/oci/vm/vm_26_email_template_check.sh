#!/bin/bash
# TRACED VM: read-only check that the RUNNING API image renders the branded authentication emails (Phase 9).
# Renders each template in EN and AR inside the image (no email is sent) and prints the header logo tag and
# whether a plain-text part exists. Also checks the logo URL is publicly reachable from the server.
# Usage (root): vm_26_email_template_check.sh
set -uo pipefail
. /etc/traced/api.conf
echo "image traced-api:$REF"
docker run --rm "traced-api:$REF" node --import tsx -e "
import('./server/src/modules/mail/templates.ts').then((m) => {
  for (const name of ['verify_email','reset_password','password_changed','account_setup','account_exists']) for (const l of ['en','ar']) {
    const r = m.renderTemplate(name, l, { link: 'https://www.tracedmena.life/traced/account/x' });
    const img = (r.html.match(/<img src=\"[^\"]+\" width=\"\\d+\" height=\"\\d+\" alt=\"[^\"]+\"/) || ['NO LOGO'])[0];
    console.log(name.padEnd(17), l, img.includes(m.LOGO_URL) ? 'logo OK' : 'LOGO MISSING', '| text part', r.text.length > 20 ? 'OK' : 'MISSING', '| ' + img);
  }
});"
echo "logo URL from the server: $(curl -s -o /dev/null -w '%{http_code} %{content_type} %{size_download} bytes' https://www.tracedmena.life/media/traced-mena-logo.png)"
