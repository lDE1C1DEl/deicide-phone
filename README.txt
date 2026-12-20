DEICIDE phone app  (offline-first web app)
==========================================
Easiest: in DEICIDE open  AI Hub -> Phone,  paste a GitHub token (classic, 'public_repo'), press "Publish phone app".
         It creates a free GitHub Pages site with ONLY these files and fills in the address for you.

By hand: upload this whole folder to any HTTPS static host (GitHub Pages, Netlify, Cloudflare Pages),
         then paste the address into AI Hub -> Phone -> "App web address".

It must be HTTPS: browsers only allow offline mode and encryption on secure pages.
Nothing secret is in these files. The pairing key travels only inside the QR code (in the #fragment of the link,
which is never sent to a server).
