'use strict';
// Peach wish card, 1200x1050. The paper is 1162x770 at (19,265), as in the reference drawing.
// The rack face uses heavier lines and stronger colour, because it is shown about 100 px wide.
const WishCard=(()=>{
  const noise=(id,color,extra='')=>'<filter id="'+id+'" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" '+extra+'/><feColorMatrix values="'+color+'"/></filter>';
  const bleed=(id,frequency,octaves,seed,scale,blur)=>'<filter id="'+id+'" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="'+
    frequency+'" numOctaves="'+octaves+'" seed="'+seed+'" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="'+scale+'"/>'+(blur?'<feGaussianBlur stdDeviation="'+blur+'"/>':'')+'</filter>';
  const stops=colors=>colors.map((c,i)=>'<stop offset="'+i/(colors.length-1)+'" stop-color="'+c+'"/>').join('');
  const shapes={
    sheet:'M20 267Q310 264 600 266T1180 267Q1182 520 1180 780T1179 1033Q880 1036 600 1034T21 1034Q18 780 20 640T20 267Z',
    peach:'M425 652C405 640 400 618 432 590C462 565 505 552 548 554C606 556 655 595 694 645C731 693 752 748 751 805C750 880 727 950 686 1000C668 1022 655 1034 640 1046H288C258 1012 236 966 223 918C211 868 219 806 239 752C256 708 278 676 306 652C340 632 385 628 425 652Z',
    lobe:'M425 655C474 664 532 700 570 756C602 806 618 862 617 930C616 972 611 1010 603 1046H288C258 1012 236 966 223 918C211 868 219 806 262 746C300 694 352 650 425 655Z',
    leaf:'M366 584C384 552 392 528 392 500C392 452 424 412 476 384C516 364 562 356 612 361C668 368 716 398 740 444C752 470 774 482 806 491C842 508 866 552 860 604C852 566 836 532 806 513C776 500 742 508 704 519C660 530 612 520 560 523C508 522 470 504 438 516C406 530 388 560 366 584Z',
    twig:'M268 642C232 664 186 668 138 684V948C156 914 184 908 206 888C222 870 210 838 224 806C240 772 276 750 272 706C270 684 264 664 268 642Z',
  };
  const seam='M425 655C474 664 532 700 570 756C602 806 618 862 617 930C616 972 611 1010 603 1046';
  const loop='M593 268C578 206 556 140 556 88C556 46 574 26 600 26S644 46 644 88C644 140 622 206 607 268';
  const knot='<path d="M600 286H78.5V299.5H52M600 292.5H87V307H43.5V293H53V287H67V325.5H49.5V649M41.7 649V318H59V293"/>';
  const book={peach:.66,leaf:['#87997a','#a9b48c','#cfcc9e'],back:['#f0918a','#ec8580'],front:['#f4a898','#ee8c86'],mottle:.2,
    rim:['#c4775f',2.6],seam:['#c65f5f',5,.55],leafRim:['#66774f',2.4],branch:['#745a42',3],vein:2.6,edge:['#5b2f2c',4],cord:[21,17]};
  const rack={peach:.96,leaf:['#5f8054','#86a062','#b3ba74'],back:['#e9736f','#e56a69'],front:['#f08f82','#e87672'],mottle:0,
    rim:['#b8604c',9],seam:['#b8484a',13,.7],leafRim:['#56693f',8],branch:['#5f4030',9],vein:4,edge:['#7a4428',12],cord:[34,24]};
  function face(small,pale){
    const s=small?rack:pale?{...book,peach:.42}:book,use=(id,attrs)=>'<use href="#'+id+'" '+attrs+'/>';
    const defs=[
      noise('grain','0 0 0 0 .60  0 0 0 0 .38  0 0 0 0 .17  .95 0 0 0 -.36','baseFrequency=".035 .05" numOctaves="3" seed="8"'),
      noise('fiber','0 0 0 0 1  0 0 0 0 .97  0 0 0 0 .87  0 1.5 0 0 -.62','baseFrequency=".09 .42" numOctaves="2" seed="3"'),
      noise('mottle','0 0 0 0 1  0 0 0 0 .93  0 0 0 0 .80  0 2.1 0 0 -.86','baseFrequency=".016" numOctaves="4" seed="14"'),
      bleed('wash','.012',4,21,30,24),bleed('ink','.035',3,5,7),
      '<radialGradient id="warm" cx=".78" cy=".12" r="1.05">'+stops(['#fff1d4','#fbe8c6','#f0d2a4'])+'</radialGradient>',
      '<linearGradient id="sun" x1="1" y1="0" x2="0" y2="1"><stop stop-color="#ffdca0" stop-opacity=".25"/><stop offset="1" stop-color="#dc9a5c" stop-opacity=".42"/></linearGradient>',
      '<linearGradient id="green" x1="0" y1="1" x2="1" y2="0">'+stops(s.leaf)+'</linearGradient>',
      '<linearGradient id="red">'+stops(['#8f2320','#d1433a','#9b2824'])+'</linearGradient>',
      ...Object.entries(shapes).map(([id,d])=>'<path id="'+id+'" d="'+d+'"/><clipPath id="in-'+id+'"><use href="#'+id+'"/></clipPath>')].join('');
    const vein='fill="none" stroke="'+(small?'#dcdfae':'#7f8b66')+'" stroke-width="'+s.vein+'" opacity=".7"';
    const leaves=
      '<g clip-path="url(#in-twig)">'+use('twig','fill="url(#green)"')+'<g filter="url(#wash)"><ellipse cx="180" cy="720" rx="60" ry="30" fill="#7c9480"/><ellipse cx="225" cy="800" rx="36" ry="60" fill="#c9c88f"/></g>'+
      '<path d="M264 650C224 704 180 760 146 850M236 690Q190 700 150 742M206 732Q216 760 206 800M178 780Q196 810 186 850" '+vein+'/></g>';
    const fruit=
      '<g clip-path="url(#in-peach)">'+use('peach','fill="#f7c9a0"')+'<g filter="url(#wash)"><path d="M440 650C520 560 640 580 700 690C760 800 740 900 690 960C640 860 600 740 440 650Z" fill="'+s.back[0]+'"/>'+
      '<ellipse cx="560" cy="640" rx="120" ry="42" fill="'+s.back[1]+'"/><ellipse cx="690" cy="900" rx="46" ry="110" fill="#f2a383"/><ellipse cx="480" cy="585" rx="80" ry="22" fill="#f7c78f"/></g></g>'+
      '<g clip-path="url(#in-lobe)">'+use('lobe','fill="#fad5ae"')+'<g filter="url(#wash)"><path d="M400 670C500 660 600 780 612 960C560 1010 500 1000 470 900C440 800 380 760 400 670Z" fill="'+s.front[0]+'"/>'+
      '<ellipse cx="440" cy="725" rx="90" ry="48" fill="'+s.front[1]+'"/><ellipse cx="560" cy="860" rx="42" ry="120" fill="#f09a8e"/><ellipse cx="275" cy="860" rx="52" ry="130" fill="#f9dfb4"/><ellipse cx="400" cy="960" rx="110" ry="60" fill="#f9d8ac"/></g></g>'+
      (s.mottle?'<g clip-path="url(#in-peach)"><rect x="200" y="540" width="570" height="510" filter="url(#mottle)" opacity="'+s.mottle+'"/></g>':'')+
      '<g fill="none" filter="url(#ink)" stroke-linecap="round">'+use('peach','stroke="'+s.rim[0]+'" stroke-width="'+s.rim[1]+'" opacity=".6"')+
      '<path d="'+seam+'" stroke="'+s.seam[0]+'" stroke-width="'+s.seam[1]+'" opacity="'+s.seam[2]+'"/><path d="M425 652C462 622 500 606 548 592" stroke="#c65f5f" stroke-width="'+(small?8:4)+'" opacity=".45"/></g>';
    const branch=
      '<path d="M166 508C166 496 184 492 208 498C216 520 238 536 266 541C286 556 322 574 352 560C366 556 368 566 358 574C346 582 336 584 336 588C378 590 414 606 426 652C414 662 396 660 390 654C394 620 372 604 330 598C296 594 262 590 246 598C230 600 222 592 226 580C214 556 190 530 170 522Z" fill="#a98a69" stroke="'+s.branch[0]+'" stroke-width="'+s.branch[1]+'" filter="url(#ink)"/>'+
      '<path d="M196 508Q216 548 252 560Q300 582 350 586Q404 598 412 648" fill="none" stroke="#e1c69c" stroke-width="5" opacity=".7"/>'+
      '<path d="M300 592C298 616 284 632 266 648M358 582Q372 566 384 548" fill="none" stroke="#a39a6a" stroke-width="7" stroke-linecap="round"/>';
    const leaf=
      '<g clip-path="url(#in-leaf)">'+use('leaf','fill="url(#green)"')+'<g filter="url(#wash)"><ellipse cx="450" cy="440" rx="70" ry="60" fill="#7c9480"/><ellipse cx="640" cy="400" rx="100" ry="26" fill="#b9c088"/><ellipse cx="610" cy="495" rx="90" ry="24" fill="#8a9c78"/><ellipse cx="830" cy="530" rx="40" ry="40" fill="#8a9a63"/></g>'+
      '<path d="M370 578C408 510 470 462 560 440C650 424 716 460 806 498Q846 520 860 600M436 502Q440 440 490 392M500 462Q520 410 580 372M580 437Q610 400 668 384M480 470Q520 492 560 520M560 442Q600 480 650 518M650 436Q690 476 720 508" '+vein+'/></g>'+
      '<g fill="none" stroke="'+s.leafRim[0]+'" stroke-width="'+s.leafRim[1]+'" opacity=".6" filter="url(#ink)">'+use('leaf','')+use('twig','')+'</g>';
    const border=small?'<path d="M46 290H1154V1008H46Z" fill="none" stroke="#c9685c" stroke-width="9" opacity=".6"/>':
      '<g fill="none" stroke="#d9857a" stroke-width="2.6" opacity=".85">'+['1 0 0 1 0 0','-1 0 0 1 1200 0','1 0 0 -1 0 1298','-1 0 0 -1 1200 1298'].map(m=>'<g transform="matrix('+m+')">'+knot+'</g>').join('')+'</g>';
    const cord='<g fill="none" stroke-linecap="round"><path d="'+loop+'" stroke="#7a1a1a" stroke-width="'+s.cord[0]+'"/><path d="'+loop+'" stroke="#c92f28" stroke-width="'+s.cord[1]+'"/>'+
      (small?'':'<path d="'+loop+'" stroke="#e2574a" stroke-width="5" stroke-dasharray="3 6" opacity=".45"/>')+'</g>'+
      '<path d="M582 258Q600 250 618 258L616 306H584Z" fill="url(#red)" stroke="#6f1a19" stroke-width="3"/><path d="M600 264V300" stroke="#f1a78e" stroke-width="3" stroke-dasharray="8 6"/>'+
      '<circle cx="600" cy="322" r="17" fill="none" stroke="#8f2320" stroke-width="12"/><circle cx="600" cy="322" r="17" fill="none" stroke="#d2493d" stroke-width="5"/><circle cx="600" cy="322" r="11" fill="#5a3222"/>';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1050" viewBox="0 0 1200 1050"><defs>'+defs+'</defs>'+use('sheet','fill="url(#warm)"')+
      '<g clip-path="url(#in-sheet)">'+(small?use('sheet','fill="url(#sun)"'):'')+
      '<rect y="260" width="1200" height="790" filter="url(#grain)" opacity=".22"/><rect y="260" width="1200" height="790" filter="url(#fiber)" opacity=".28"/>'+
      '<g transform="translate(-125 -5)" opacity="'+s.peach+'">'+leaves+fruit+branch+leaf+'</g>'+border+'<path d="M20 267H1180" stroke="#fffaf0" stroke-width="7" opacity=".8"/></g>'+
      use('sheet','fill="none" stroke="'+s.edge[0]+'" stroke-width="'+s.edge[1]+'"')+'<ellipse cx="604" cy="327" rx="25" ry="24" fill="#7d4a30" opacity=".3"/>'+cord+'</svg>';
  }
  return {face};
})();
