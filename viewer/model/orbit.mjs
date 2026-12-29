// SPDX-License-Identifier: Apache-2.0
import { workshop, TAU } from './geometry.mjs'
import { engraving } from './lettering.mjs'

// Orbit 35, a fictional compact film camera. Units are arbitrary.
// The optical axis points along +Z. All finishing details are geometry.
export function orbit35() {
  const tools = workshop()
  const { at, box, lathe, cylinder, knurl, line, finishModel } = tools
  const { text, arc } = engraving(tools)
  const place = (x,y,z,fn) => at(x,y,z,'front',0,fn)
  const slab = (name,x,y,z,w,h,d,r,b) => place(x,y,z,()=>box(name,w,h,d,r,b))
  const shell = (name,y,w,h,d,r,b) => at(0,y,0,'up',0,()=>box(name,w,d,h,r,b,10))
  const radial = (n,fn) => {
    for (let i=0;i<n;i++) at(0,0,0,'front',TAU*i/n,()=>fn(i))
  }
  const screw = (x,y,z,size=.035) => place(x,y,z,() => {
    cylinder('gun',size,0,.008,.002,16)
    line('ink',-size*.62,-size*.28,size*.62,size*.28,.009,.008)
  })

  // Shell, top plate and rubber seals.
  shell('rubber',-.174,3.80,1.57,1.16,.345,.055)
  shell('leather',-.195,3.83,1.484,1.186,.356,.042)
  shell('gun',-.945,3.79,.037,1.15,.34,.007)
  shell('silver',-1.024,3.817,.134,1.18,.35,.032)
  shell('black',.557,3.79,.057,1.15,.34,.012)
  shell('bright',.587,3.82,.032,1.176,.345,.006)
  shell('silver',.822,3.832,.458,1.19,.353,.044)
  shell('silver',1.039,3.738,.033,1.134,.324,.008)
  // Warm grip with five rounded flutes.
  at(-1.446,-.187,.565,'up',0,()=>box('leather',.54,.284,1.458,.136,.054,10))
  for (let i=0;i<5;i++) {
    slab('leather',-1.57+i*.062,-.186,.699,.043,1.20,.031,.021,.011)
  }
  // Rewind indicator, self timer and release catch.
  place(-.94,.286,.591,()=>{
    cylinder('gun',.132,0,.03,.009)
    cylinder('bright',.115,.03,.065)
    cylinder('black',.091,.065,.072,.003)
    cylinder('hot',.079,.071,.097,.012)
  })
  place(-.765,-.435,.591,()=>{
    cylinder('bright',.091,0,.03)
    cylinder('gun',.073,.03,.064)
    cylinder('black',.061,.064,.069,.002)
    line('paper',-.024,-.025,.024,.025,.07,.009)
  })
  // Nameplate and the two viewfinder windows.
  text('ink','ORBIT',-.276,.836,.596,.115,1.13,.151)
  text('hot','35',.189,.836,.596,.115,1.07,.155)
  slab('gun',1.205,.823,.594,.746,.36,.038,.066,.013)
  slab('bright',1.205,.823,.619,.718,.344,.026,.06,.01)
  slab('enamel',1.205,.823,.64,.67,.304,.034,.051,.012)
  slab('recess',1.075,.823,.66,.348,.243,.017,.037,.007)
  slab('finder',1.075,.823,.67,.301,.205,.012,.032,.005)
  slab('blue',1.052,.89,.677,.204,.025,.004,.012,.001)
  slab('glass',1.075,.823,.681,.312,.212,.014,.04,.006)
  place(1.392,.823,.656,()=>{
    cylinder('gun',.102,0,.016)
    cylinder('recess',.088,.016,.022,.002)
    cylinder('finder',.066,.022,.028,.002)
    cylinder('blue',.038,.028,.032,.001)
    cylinder('glass',.071,.032,.042,.003)
  })
  for (let j=0;j<3;j++) for (let i=0;i<2;i++) {
    place(.649+i*.045,.773+j*.05,.595,()=>cylinder('gun',.012,0,.003,.001,10))
  }
  // Fluted diffuser and a polished rim.
  slab('gun',-1.23,.829,.596,.75,.333,.03,.048,.01)
  slab('bright',-1.23,.829,.616,.727,.311,.026,.037,.01)
  slab('recess',-1.23,.829,.63,.691,.28,.022,.03,.009)
  slab('flash',-1.23,.829,.642,.632,.224,.012,.022,.005)
  for (let i=0;i<26;i++) {
    const x=-1.524+i*.0235
    line('silver',x,.736,x,.922,.649,.007)
    line('bright',x+.006,.736,x+.006,.922,.65,.004)
  }
  line('paper',-1.523,.861,-.93,.861,.652,.032)
  // Removable lens assembly. Profiles alternate polished lips and dark recesses.
  place(.232,-.156,.592,()=>{
    lathe('rubber',[[.907,0,.6],[.899,.034],[.858,.054],[0,.054]],96)
    lathe('bright',[[.871,.035],[.869,.072],[.851,.09],[.807,.09]],96)
    cylinder('gun',.837,.088,.139,.008,96)
    cylinder('black',.806,.135,.217,.012,96)
    knurl('black',.826,.018,.142,.207,104)
    cylinder('bright',.81,.213,.246,.007,96)
    cylinder('enamel',.786,.246,.365,.005,96)
    radial(72,i=>{
      const z0=.259, z1=i%6===0 ? .319 : .29
      at(0,.786,z0,'up',0,()=>line(i===0?'hot':'paper',0,0,0,-(z1-z0),.002,i%6===0?.011:.005))
    })
    cylinder('gun',.803,.349,.39,.009,96)
    cylinder('black',.79,.39,.702,.008,96)
    knurl('rubber',.814,.026,.407,.685,132)
    lathe('gun',[[.788,.697],[.793,.703],[.793,.73],[.787,.736],[.542,.736]],96)
    lathe('enamel',[[.775,.736],[.781,.744],[.781,.802],[.773,.81],[.529,.81]],96)
    lathe('bright',[[.778,.803],[.778,.824],[.77,.833],[.744,.833]],96)
    lathe('black',[[.749,.817],[.749,.854],[.731,.87],[.545,.87],[.52,.848],[.52,.813]],96)
    lathe('gun',[[.718,.87],[.709,.87],[.705,.868]],96)
    lathe('gun',[[.566,.868],[.561,.873],[.552,.873],[.549,.868]],96)
    arc('paper','O R B I T   O P T I C S',.633,.873,.061,false,.96)
    arc('paper','1:1.8   45 MM   MC',.631,.873,.063,true,1.12)
    for (const side of [-1,1]) {
      place(side*.634,0,.87,()=>cylinder(side<0?'hot':'paper',side<0?.031:.016,0,.008,.002,16))
    }
    lathe('recess',[[.523,.817],[.515,.80],[.487,.767],[.465,.745],[.445,.698],[0,.695]],96)
    for (let i=0;i<4;i++) {
      const r=.513-i*.017, z=.802-i*.024
      lathe('black',[[r,z],[r-.007,z],[r-.007,z-.018]],96)
    }
    lathe('optic',[[.45,.711],[0,.711]],96,.446)
    // Iris, lens coating and specular reflections sit at different depths.
    radial(9,()=>line('finder',-.085,.154,.085,.154,.715,.004))
    lathe('glass',[[.45,.727],[.388,.758],[.30,.778],[.18,.798],[0,.807]],96)
    place(-.146,.157,.805,()=>{
      cylinder('blue',.026,0,.003,.001,20)
      cylinder('paper',.013,.003,.006,.001,20)
    })
    place(-.227,.121,.809,()=>cylinder('bright',.009,0,.003,.001,12))
  })

  // Top controls and calibration engravings.
  at(0,1.055,0,'up',0,()=>{
    const dial = (x,y,r,light) => place(x,y,0,()=>{
      cylinder('black',r+.018,0,.026)
      cylinder('gun',r,.026,.052)
      cylinder(light?'silver':'black',r-.012,.052,.185,.009)
      knurl(light?'bright':'gun',r,.015,.066,.168,68)
      cylinder(light?'bright':'black',r-.02,.18,.207,.009)
      cylinder('enamel',r-.048,.201,.214,.004)
      radial(36,i=>line(i===0?'hot':'paper',0,r-.066,0,r-(i%3?.085:.114),.215,i%3?.006:.011))
      if (light) {
        cylinder('silver',.162,.214,.239)
        cylinder('gun',.098,.233,.245,.004)
        line('black',-.04,0,.04,0,.246,.012)
      } else {
        text('paper','ISO',0,0,.217,.072)
        text('hot','400',0,-.104,.217,.044)
      }
    })
    dial(-1.36,.013,.356,true)
    dial(1.316,0,.357,false)
    place(-.677,-.19,0,()=>{
      cylinder('gun',.206,0,.031)
      cylinder('bright',.186,.024,.083)
      cylinder('enamel',.153,.079,.09,.004)
      cylinder('hot',.139,.087,.143,.016)
    })
    place(.669,-.166,0,()=>{
      cylinder('gun',.115,0,.022)
      cylinder('enamel',.102,.02,.036)
      cylinder('blue',.075,.034,.041,.003)
    })
    slab('gun',0,0,.025,.60,.65,.04,.035,.009)
    slab('rubber',0,0,.054,.529,.622,.027,.017,.005)
    for (const sign of [-1,1]) {
      slab('bright',sign*.234,0,.086,.086,.636,.072,.013,.006)
      slab('silver',sign*.183,0,.113,.123,.627,.031,.013,.005)
    }
    for (let i=0;i<4;i++) place(0,.105-i*.067,.067,()=>cylinder('amber',.022,0,.009,.003,16))
    screw(-.896,.262,0)
    screw(.88,.237,0)
    line('hot',.861,0,.921,0,.002,.033)
  })
  // Sides, strap lugs and the back are inspectable too.
  for (const sign of [-1,1]) {
    at(sign*1.907,.384,0,sign<0?'left':'right',0,()=>{
      cylinder('gun',.131,0,.036)
      cylinder('silver',.111,.032,.119)
      cylinder('bright',.131,.115,.156)
      cylinder('gun',.061,.152,.166,.004)
      screw(0,0,.166,.038)
      at(0,-.122,.081,'right',0,()=>{
        lathe('bright',[[.126,-.013],[.131,.009],[.116,.029],[.094,.025],[.082,.01],[.082,-.012],
          [.095,-.026],[.116,-.026],[.126,-.013]],28)
      })
    })
  }
  at(0,0,-.593,'back',0,()=>{
    slab('black',.069,-.186,.022,3.17,1.462,.06,.096,.021)
    slab('leather',.07,-.18,.052,3.063,1.351,.027,.072,.012)
    slab('gun',0,-.18,.079,.903,.917,.052,.067,.012)
    slab('enamel',0,-.18,.105,.79,.809,.034,.035,.008)
    slab('paper',0,-.18,.125,.669,.69,.012,.014,.004)
    slab('hot',0,.021,.134,.67,.213,.006,.006,.002)
    text('paper','COLOR',0,.022,.14,.087)
    text('ink','400',0,-.19,.14,.136)
    text('ink','36 EXP',0,-.392,.14,.06)
    slab('rubber',-1.078,.829,.06,.72,.372,.125,.067,.038)
    slab('gun',-1.078,.829,.124,.594,.287,.016,.045,.006)
    slab('finder',-1.078,.829,.136,.479,.237,.023,.027,.007)
    slab('glass',-1.078,.829,.151,.451,.227,.012,.031,.005)
    screw(1.45,.827,.004)
    screw(-.511,.827,.004)
    text('ink','ORBIT 35',.459,.827,.004,.088)
  })
  at(0,-1.09,0,'down',0,()=>{
    cylinder('gun',.173,0,.016)
    cylinder('ink',.115,.016,.023,.003)
    screw(-1.258,0,.001,.102)
    screw(1.258,0,.001,.102)
  })
  return finishModel()
}
