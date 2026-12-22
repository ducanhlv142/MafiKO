const shapes:Record<string,readonly string[]>={
    appearance:["M12 3a9 9 0 1 0 0 18h1.5a1.5 1.5 0 0 0 1.1-2.5A1.5 1.5 0 0 1 15.7 16H18a3 3 0 0 0 3-3 9 9 0 0 0-9-10z","M7.5 10h.01M10 6.5h.01M15 7.5h.01M18 11h.01"],
    dashboard:["M3 3h7v7H3z","M14 3h7v7h-7z","M3 14h7v7H3z","M14 14h7v7h-7z"],
    wallet:["M20 8V5H5a2 2 0 0 0 0 4h15v11H5a2 2 0 0 1-2-2V7","M20 12h-5a2 2 0 0 0 0 4h5"],
    arrows:["M4 7h15l-4-4","M19 7l-4 4","M20 17H5l4-4","M5 17l4 4"],
    adjust:["M4 7h16","M4 17h16","M9 4v6","M15 14v6"],
    chart:["M3 3v18h18","M8 16v-5","M13 16V7","M18 16V4"],
    loan:["M3 9l9-5 9 5","M4 10h16","M6 10v8M12 10v8M18 10v8","M3 21h18"],
    saving:["M4 11a7 7 0 0 1 11-6l3-2v4l3 3v5h-3l-2 4h-3v-2H8v2H5l-1-4H2v-4z","M14 9h.01"],
    target:["M21 12a9 9 0 1 1-9-9","M17 12a5 5 0 1 1-5-5","M12 12l8-8","M16 4h4v4"],
    repeat:["M17 2l4 4-4 4","M3 11V8a2 2 0 0 1 2-2h16","M7 22l-4-4 4-4","M21 13v3a2 2 0 0 1-2 2H3"],
    layers:["M12 3l9 5-9 5-9-5z","M3 12l9 5 9-5","M3 16l9 5 9-5"],
    shield:["M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z","M9 12l2 2 4-4"],
    history:["M3 12a9 9 0 1 0 3-6.7L3 8","M3 3v5h5","M12 7v5l3 2"],
    search:["M20 20l-4-4","M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0z"],
    menu:["M4 6h16","M4 12h16","M4 18h16"],
    close:["M6 6l12 12M18 6L6 18"],
    plus:["M12 5v14M5 12h14"],
    chevron:["M9 18l6-6-6-6"],
    globe:["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20","M2 12h20","M12 2c-5 5-5 15 0 20M12 2c5 5 5 15 0 20"],
    down:["m6 9 6 6 6-6"],check:["m5 12 4 4L19 6"],
    income:["M7 17 17 7M7 7v10h10"],expense:["M7 17 17 7M7 7h10v10"],
    refresh:["M20 7v5h-5","M4 17v-5h5","M6 8a7 7 0 0 1 12-2l2 6","M18 16a7 7 0 0 1-12 2l-2-6"],
    calendar:["M4 6h16v15H4z","M8 3v6M16 3v6M4 11h16"],
    lock:["M6 11h12v10H6z","M8 11V7a4 4 0 1 1 8 0v4"],
};
export function uiIcon(name:string):SVGSVGElement {
    const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
    for(const [key,value] of Object.entries({viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.7","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true",focusable:"false"}))svg.setAttribute(key,value);
    svg.classList.add("ui-icon");
    for(const d of shapes[name]??shapes.dashboard){const path=document.createElementNS(ns,"path");path.setAttribute("d",d);svg.append(path);}
    return svg;
}
