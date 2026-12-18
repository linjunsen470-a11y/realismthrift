export function resolveTikTokPixelId(value: string | undefined) {
  const id = value?.trim() ?? "";
  return /^[A-Z0-9]{20}$/.test(id) ? id : "";
}

// TikTok's direct-install SDK observes SPA history changes after the initial page().
export function tikTokPixelBaseCode(pixelId: string) {
  const id = resolveTikTokPixelId(pixelId);
  if (!id) return "";
  return `!function(w,d,t){
    w.TiktokAnalyticsObject=t;
    var ttq=w[t]=w[t]||[];
    if(ttq._i&&ttq._i['${id}'])return;
    ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"];
    ttq.setAndDefer=function(q,m){q[m]=function(){q.push([m].concat(Array.prototype.slice.call(arguments,0)))}};
    function defer(q){
      for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(q,ttq.methods[i]);
      return q;
    }
    defer(ttq);
    ttq.instance=function(id){return defer(ttq._i[id]||[])};
    ttq.load=function(id,options){
      var src="https://analytics.tiktok.com/i18n/pixel/events.js";
      ttq._i=ttq._i||{};ttq._i[id]=[];ttq._i[id]._u=src;
      ttq._t=ttq._t||{};ttq._t[id]=+new Date;
      ttq._o=ttq._o||{};ttq._o[id]=options||{};
      var script=d.createElement("script");
      script.async=true;script.src=src+"?sdkid="+id+"&lib="+t;
      d.head.appendChild(script);
    };
    ttq.load('${id}');
    ttq.page();
  }(window,document,'ttq');`;
}
