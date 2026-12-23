FROM node:24-alpine

# CI passes a new value on every run, so this layer is never reused from the build cache
# and each image gets Alpine's latest security fixes (e.g. nginx 1.30.7 for nginx2shell).
ARG APK_CACHE_BUST=
RUN echo "apk cache bust: ${APK_CACHE_BUST}" \
  && apk upgrade --no-cache \
  && apk add --no-cache nginx su-exec

COPY docker/nginx.conf /etc/nginx/http.d/default.conf
COPY docker/entrypoint.sh /usr/local/bin/openbanners-entrypoint
COPY dist /usr/share/nginx/html
COPY server/package.json server/package-lock.json /usr/share/nginx/server/
RUN npm ci --prefix /usr/share/nginx/server --omit=dev --no-audit --no-fund
COPY server/banner-id.mjs server/banner-meta.mts server/page-meta.mjs server/plan-preview-image.mts /usr/share/nginx/server/
COPY server/banner-meta-tests.mts /usr/share/nginx/server/banner-meta-tests.mts
COPY server/banner-together-signal.mjs /usr/share/nginx/server/banner-together-signal.mjs
COPY server/banner-together-signal-tests.mjs /usr/share/nginx/server/banner-together-signal-tests.mjs
COPY server/passphrases.mjs server/passphrases-telegram.mjs server/passphrases-admin.mjs server/synced-settings.mjs server/overlay-backup.mjs server/data-export.mjs server/translations.mjs server/translations-telegram.mjs /usr/share/nginx/server/
COPY server/passphrases-tests.mjs server/passphrase-confirmations-tests.mjs server/passphrases-telegram-tests.mjs server/synced-settings-tests.mjs server/overlay-backup-tests.mjs server/data-export-tests.mjs server/translations-tests.mjs /usr/share/nginx/server/
# "Join on Telegram" (one-time codes + @OpenBannersBot invite links).
COPY server/telegram-join.mjs server/telegram-join-tests.mjs /usr/share/nginx/server/
# The translation editor checks suggestions against the English keys and the bundled locales.
COPY src/i18n/keys.json /usr/share/nginx/server/i18n/keys.json
COPY src/i18n/locales /usr/share/nginx/server/i18n/locales
# Banner reviews (server/reviews.mjs imports the one tag list from ../src/reviewTags.mjs).
COPY server/reviews.mjs server/reviews-telegram.mjs server/reviews-tests.mjs /usr/share/nginx/server/
COPY src/reviewTags.mjs /usr/share/nginx/src/reviewTags.mjs

RUN mkdir -p /run/nginx \
  && chmod +x /usr/local/bin/openbanners-entrypoint \
  && node --test /usr/share/nginx/server/banner-together-signal-tests.mjs /usr/share/nginx/server/banner-meta-tests.mts \
    /usr/share/nginx/server/passphrases-tests.mjs /usr/share/nginx/server/passphrase-confirmations-tests.mjs /usr/share/nginx/server/passphrases-telegram-tests.mjs \
    /usr/share/nginx/server/synced-settings-tests.mjs /usr/share/nginx/server/overlay-backup-tests.mjs /usr/share/nginx/server/data-export-tests.mjs \
    /usr/share/nginx/server/translations-tests.mjs /usr/share/nginx/server/telegram-join-tests.mjs /usr/share/nginx/server/reviews-tests.mjs \
  && rm /usr/share/nginx/server/banner-together-signal-tests.mjs /usr/share/nginx/server/banner-meta-tests.mts \
    /usr/share/nginx/server/passphrases-tests.mjs /usr/share/nginx/server/passphrase-confirmations-tests.mjs /usr/share/nginx/server/passphrases-telegram-tests.mjs \
    /usr/share/nginx/server/synced-settings-tests.mjs /usr/share/nginx/server/overlay-backup-tests.mjs /usr/share/nginx/server/data-export-tests.mjs \
    /usr/share/nginx/server/translations-tests.mjs /usr/share/nginx/server/telegram-join-tests.mjs /usr/share/nginx/server/reviews-tests.mjs \
  && mkdir -p /data && chown node:node /data \
  && if find /bin /sbin /usr/bin /usr/sbin /usr/local/bin /usr/local/sbin -name 'php*' | grep -q .; then echo "PHP must not be present in this image" >&2; exit 1; fi \
  && nginx -t

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "const h=require('node:http');const ok=(u)=>new Promise((r)=>h.get(u,(s)=>{s.resume();r(s.statusCode===200)}).on('error',()=>r(false)));Promise.all([ok('http://127.0.0.1:8787/_openbanners/banner-together/v3/health'),ok('http://127.0.0.1:8788/')]).then((a)=>process.exit(a.every(Boolean)?0:1))"

CMD ["openbanners-entrypoint"]
