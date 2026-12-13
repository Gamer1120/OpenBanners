// Hands the Bannergress sign-in result (?code=&state= or ?error=) to the Android app with an intent: link
// that names the app's package, so it works even when Android hasn't verified the App Link.
(function () {
  var link = document.getElementById("open");
  if (!/Android/i.test(navigator.userAgent)) {
    document.getElementById("android").hidden = true;
    document.getElementById("other").hidden = false;
    link.hidden = true;
    return;
  }
  var intent = "intent://" + location.host + location.pathname + location.search +
    "#Intent;scheme=https;package=org.openbanners.app;end";
  link.href = intent;
  if (location.search) location.replace(intent);
})();
