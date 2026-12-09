// Temporary diagnostic Cloudflare Pages Function for testing WebView image saving.
// Stateless: echoes a client-generated PNG back with real https:// download headers,
// or serves the existing og-image.png with configurable Content-Type / Content-Disposition.

function safeName(raw, fallback) {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80);
  if (!clean || !clean.toLowerCase().endsWith('.png')) return fallback;
  return clean;
}

function isPng(bytes) {
  return bytes && bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') || 'attachment';
  const name = safeName(url.searchParams.get('name'), 'fest-test-schedule.png');

  const assetUrl = new URL('/assets/og-image.png', url.origin);
  const assetRes = await env.ASSETS.fetch(assetUrl);
  if (!assetRes.ok) {
    return new Response('Sample asset not found', { status: 404 });
  }
  const buf = await assetRes.arrayBuffer();

  const contentType = mode === 'octet' ? 'application/octet-stream' : 'image/png';
  const disposition = mode === 'inline'
    ? `inline; filename="${name}"`
    : `attachment; filename="${name}"`;

  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': disposition,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function onRequestPost(context) {
  const { request } = context;
  let form;
  try {
    form = await request.formData();
  } catch (err) {
    return new Response('Invalid form payload', { status: 400 });
  }

  const rawPng = String(form.get('png') || '');
  const mode = String(form.get('mode') || 'attachment');
  const name = safeName(form.get('name'), 'fest-lockscreen-test.png');

  const m = /^(?:data:image\/png;base64,)?([A-Za-z0-9+/=\s]+)$/.exec(rawPng.trim());
  if (!m) {
    return new Response('Invalid PNG payload', { status: 400 });
  }
  const b64 = m[1].replace(/\s+/g, '');
  if (b64.length > 7 * 1024 * 1024) {
    return new Response('Image too large', { status: 413 });
  }

  let bytes;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (err) {
    return new Response('Base64 decode failed', { status: 400 });
  }

  if (!isPng(bytes)) {
    return new Response('Payload is not a valid PNG', { status: 400 });
  }

  const contentType = mode === 'octet' ? 'application/octet-stream' : 'image/png';
  const disposition = mode === 'inline'
    ? `inline; filename="${name}"`
    : `attachment; filename="${name}"`;

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': disposition,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
