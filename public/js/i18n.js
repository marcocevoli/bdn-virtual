export const STR = {
  ca: {
    wxTitle: "Hora i temps", live: "Ara a Badalona", time: "Hora", weather: "Temps", now: "ara",
    wx: { clear: "Serè", cloudy: "Núvols", rain: "Pluja", storm: "Tempesta", fog: "Boira", snow: "Neu" },
    wxLive: (w) => `Temps real d'Open-Meteo: ${Math.round(w.temp)} °C, ${Math.round(w.cloud * 100)}% de núvols, vent de ${Math.round(w.wind)} km/h.`,
    wxOff: "Ara no es pot llegir el temps en directe (sense connexió o en un visor que bloqueja dades externes). L'hora sí que és la real; el temps, tria'l tu.",
    streaming: "Carregant la ciutat",
    built: "Construït el", uses: ["Habitatges", "Edifici industrial", "Oficines", "Comerç", "Equipament públic", "Edifici agrari"],
    treeKinds: ["Arbre de fulla caduca", "Arbre de fulla perenne", "Pi", "Xiprer", "Palmera"],
    treeOSM: "Arbre inventariat a OpenStreetMap · alçada del LiDAR de l'ICGC", treeApprox: "Arbre aproximat (zona verda) · alçada del LiDAR de l'ICGC",
    fromCadastre: "Planta, plantes, any i ús: Cadastre · alçada i coberta: LiDAR de l'ICGC",
    about: "Sobre el projecte", landmarks: "Edificis emblemàtics", share: "Comparteix", sources: "Fonts",
    spring: "Primavera", summer: "Estiu", autumn: "Tardor", winter: "Hivern", night: "Dia / nit",
    copied: "Enllaç copiat", loading: ["Carregant el terreny…", "Carregant els edificis…", "Dibuixant carrers i parcs…", "Plantant arbres…", "Posant el trànsit en marxa…"],
    landmarksIntro: "Edificis que l'alumnat de Badalona ha reproduït en maqueta al projecte Menuda Badalona (BDNLab). Toca'n un per volar-hi i descarregar-ne els fitxers.",
    floors: (n) => `${n} ${n === 1 ? "planta" : "plantes"} sobre rasant`, height: "alçada aprox.",
    building: "Edifici",
    kit: "Descarrega la maqueta (fitxers per tallar i imprimir)", by: "Maqueta de",
    aboutHtml: `
<h2>Badalona Maqueta Virtual</h2>
<p>Una maqueta 3D interactiva de Badalona. Pots volar per sobre de la ciutat, baixar fins al carrer, passar a la vista nocturna i canviar l'estació de l'any, tot des del navegador.</p>
<p>La idea ve del visor low-poly d'Hèlsinki i de la <a href="https://girona.aifex.com" target="_blank" rel="noopener">Maqueta Virtual de Girona</a>: volíem el mateix per a Badalona. Un agent de programació ha trobat les dades obertes i ha construït el model.</p>
<p>Els edificis emblemàtics enllacen amb les maquetes que l'alumnat de les escoles i instituts de la ciutat ha fet al projecte <a href="https://bdnlab.org/menudabadalona/descargas/" target="_blank" rel="noopener">Menuda Badalona</a> de BDNLab.</p>
<p>El trànsit, els autobusos, els trens de Rodalies i el tramvia són simulats. La llum segueix l'hora real de Badalona (posició del sol) i, quan el navegador ho permet, el temps que fa ara. Ho pots canviar al botó del rellotge. Els colors de les façanes i les finestres són aproximats: depenen de l'any de construcció i de l'ús de cada edifici. Els arbres dels carrers i dels parcs són aproximats: se situen segons el traçat dels carrers i les zones verdes, no un per un.</p>
<p>Si trobes a faltar alguna cosa del teu barri, digues-nos-ho.</p>
<h3>Dades obertes</h3>
<ul>
<li><b>Planta dels edificis i nombre de plantes</b>: Dirección General del Catastro, servei INSPIRE · <span class="lic">llicència del Cadastre (reutilització amb citació de la font)</span></li>
<li><b>Carrers, vies de tren, parcs, platges, aigua, línia de costa, espigons i arbres inventariats</b>: © col·laboradors d'<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <span class="lic">ODbL</span></li>
<li><b>Relleu, alçada dels edificis, forma de les cobertes i alçada dels arbres</b>: models d'elevacions i de superfície LiDAR 1 m 2021-2023, Institut Cartogràfic i Geològic de Catalunya (ICGC) · <span class="lic">CC BY 4.0</span></li><li><b>Color de les teulades</b>: ortofoto de l'ICGC · <span class="lic">CC BY 4.0</span></li><li><b>Any de construcció i ús dels edificis</b>: Cadastre</li><li><b>Fons marí i zones sense dades</b>: Terrain Tiles (Mapzen / AWS Open Data)</li><li><b>Temps actual</b>: <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> · <span class="lic">CC BY 4.0</span></li>
<li><b>Maquetes dels edificis emblemàtics</b>: alumnat dels centres participants a Menuda Badalona, BDNLab · <span class="lic">CC BY-NC-SA 4.0</span></li>
</ul>
<h3>Com moure's</h3>
<p><b>Al mòbil</b>: arrossega amb un dit per desplaçar el mapa. Amb dos dits pots girar, pessigar per fer zoom o lliscar amunt i avall per inclinar la vista. Toca dues vegades per apropar-te.</p>
<p><b>A l'ordinador</b>: arrossega amb el botó esquerre per girar la vista i amb el dret per desplaçar-te. Fes servir la roda per fer zoom o fes doble clic on vulguis anar. També et pots moure amb W, A, S i D (Q i E giren).</p>
<p>Toca la brúixola per orientar el mapa al nord o «2D» per veure'l des de dalt. «Comparteix» copia un enllaç a la vista que estàs mirant.</p>`
  },
  es: {
    wxTitle: "Hora y tiempo", live: "Ahora en Badalona", time: "Hora", weather: "Tiempo", now: "ahora",
    wx: { clear: "Despejado", cloudy: "Nubes", rain: "Lluvia", storm: "Tormenta", fog: "Niebla", snow: "Nieve" },
    wxLive: (w) => `Tiempo real de Open-Meteo: ${Math.round(w.temp)} °C, ${Math.round(w.cloud * 100)}% de nubes, viento de ${Math.round(w.wind)} km/h.`,
    wxOff: "Ahora no se puede leer el tiempo en directo (sin conexión o en un visor que bloquea datos externos). La hora sí es la real; el tiempo, elígelo tú.",
    streaming: "Cargando la ciudad",
    built: "Construido en", uses: ["Viviendas", "Edificio industrial", "Oficinas", "Comercio", "Equipamiento público", "Edificio agrario"],
    treeKinds: ["Árbol de hoja caduca", "Árbol de hoja perenne", "Pino", "Ciprés", "Palmera"],
    treeOSM: "Árbol inventariado en OpenStreetMap · altura del LiDAR del ICGC", treeApprox: "Árbol aproximado (zona verde) · altura del LiDAR del ICGC",
    fromCadastre: "Planta, plantas, año y uso: Catastro · altura y cubierta: LiDAR del ICGC",
    about: "Sobre el proyecto", landmarks: "Edificios emblemáticos", share: "Compartir", sources: "Fuentes",
    spring: "Primavera", summer: "Verano", autumn: "Otoño", winter: "Invierno", night: "Día / noche",
    copied: "Enlace copiado", loading: ["Cargando el terreno…", "Cargando los edificios…", "Dibujando calles y parques…", "Plantando árboles…", "Poniendo en marcha el tráfico…"],
    landmarksIntro: "Edificios que el alumnado de Badalona ha reproducido en maqueta en el proyecto Menuda Badalona (BDNLab). Toca uno para volar hasta él y descargar sus archivos.",
    floors: (n) => `${n} ${n === 1 ? "planta" : "plantas"} sobre rasante`, height: "altura aprox.",
    building: "Edificio",
    kit: "Descarga la maqueta (archivos para cortar e imprimir)", by: "Maqueta de",
    aboutHtml: `
<h2>Badalona Maqueta Virtual</h2>
<p>Una maqueta 3D interactiva de Badalona. Puedes sobrevolar la ciudad, bajar hasta la calle, pasar a la vista nocturna y cambiar la estación del año, todo desde el navegador.</p>
<p>La idea viene del visor low-poly de Helsinki y de la <a href="https://girona.aifex.com" target="_blank" rel="noopener">Maqueta Virtual de Girona</a>: queríamos lo mismo para Badalona. Un agente de programación ha encontrado los datos abiertos y ha construido el modelo.</p>
<p>Los edificios emblemáticos enlazan con las maquetas que el alumnado de las escuelas e institutos de la ciudad ha hecho en el proyecto <a href="https://bdnlab.org/menudabadalona/descargas/" target="_blank" rel="noopener">Menuda Badalona</a> de BDNLab.</p>
<p>El tráfico, los autobuses, los trenes de Rodalies y el tranvía son simulados. La luz sigue la hora real de Badalona (posición del sol) y, cuando el navegador lo permite, el tiempo que hace ahora. Puedes cambiarlo en el botón del reloj. Los colores de las fachadas y las ventanas son aproximados: dependen del año de construcción y del uso de cada edificio. Los árboles de calles y parques son aproximados: se sitúan según el trazado de las calles y las zonas verdes, no uno a uno.</p>
<p>Si echas en falta algo de tu barrio, cuéntanoslo.</p>
<h3>Datos abiertos</h3>
<ul>
<li><b>Planta de los edificios y número de plantas</b>: Dirección General del Catastro, servicio INSPIRE · <span class="lic">licencia del Catastro (reutilización citando la fuente)</span></li>
<li><b>Calles, vías de tren, parques, playas, agua, línea de costa, espigones y árboles inventariados</b>: © colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <span class="lic">ODbL</span></li>
<li><b>Relieve, altura de los edificios, forma de las cubiertas y altura de los árboles</b>: modelos de elevaciones y de superficie LiDAR 1 m 2021-2023, Institut Cartogràfic i Geològic de Catalunya (ICGC) · <span class="lic">CC BY 4.0</span></li><li><b>Color de los tejados</b>: ortofoto del ICGC · <span class="lic">CC BY 4.0</span></li><li><b>Año de construcción y uso de los edificios</b>: Catastro</li><li><b>Fondo marino y zonas sin datos</b>: Terrain Tiles (Mapzen / AWS Open Data)</li><li><b>Tiempo actual</b>: <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> · <span class="lic">CC BY 4.0</span></li>
<li><b>Maquetas de los edificios emblemáticos</b>: alumnado de los centros participantes en Menuda Badalona, BDNLab · <span class="lic">CC BY-NC-SA 4.0</span></li>
</ul>
<h3>Cómo moverse</h3>
<p><b>En el móvil</b>: arrastra con un dedo para desplazar el mapa. Con dos dedos puedes girar, pellizcar para hacer zoom o deslizar arriba y abajo para inclinar la vista. Toca dos veces para acercarte.</p>
<p><b>En el ordenador</b>: arrastra con el botón izquierdo para girar la vista y con el derecho para desplazarte. Usa la rueda para hacer zoom o haz doble clic donde quieras ir. También puedes moverte con W, A, S y D (Q y E giran).</p>
<p>Toca la brújula para orientar el mapa al norte o «2D» para verlo desde arriba. «Compartir» copia un enlace a la vista que estás mirando.</p>`
  },
  en: {
    wxTitle: "Time and weather", live: "Now in Badalona", time: "Time", weather: "Weather", now: "now",
    wx: { clear: "Clear", cloudy: "Cloudy", rain: "Rain", storm: "Storm", fog: "Fog", snow: "Snow" },
    wxLive: (w) => `Live weather from Open-Meteo: ${Math.round(w.temp)} °C, ${Math.round(w.cloud * 100)}% cloud, wind ${Math.round(w.wind)} km/h.`,
    wxOff: "Live weather isn't available right now (offline, or a viewer that blocks outside data). The time is real; pick the weather yourself.",
    streaming: "Streaming city",
    built: "Built in", uses: ["Housing", "Industrial building", "Offices", "Retail", "Public facility", "Farm building"],
    treeKinds: ["Deciduous tree", "Evergreen tree", "Pine", "Cypress", "Palm tree"],
    treeOSM: "Tree mapped in OpenStreetMap · height from ICGC LiDAR", treeApprox: "Approximate tree (green area) · height from ICGC LiDAR",
    fromCadastre: "Footprint, storeys, year and use: Spanish Cadastre · height and roof: ICGC LiDAR",
    about: "About", landmarks: "Landmark buildings", share: "Share", sources: "Sources",
    spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter", night: "Day / night",
    copied: "Link copied", loading: ["Loading terrain…", "Loading buildings…", "Drawing streets and parks…", "Planting trees…", "Starting the traffic…"],
    landmarksIntro: "Buildings that Badalona's students recreated as scale models in BDNLab's Menuda Badalona project. Tap one to fly there and download its files.",
    floors: (n) => `${n} ${n === 1 ? "storey" : "storeys"} above ground`, height: "approx. height",
    building: "Building",
    kit: "Download the scale-model kit (cut and print files)", by: "Model by",
    aboutHtml: `
<h2>Badalona Maqueta Virtual</h2>
<p>An interactive 3D scale model of Badalona. You can fly over the city, zoom down to street level, switch to night view and change the season, all in your browser.</p>
<p>It is inspired by the Helsinki low-poly viewer and by <a href="https://girona.aifex.com" target="_blank" rel="noopener">Girona Maqueta Virtual</a>: we wanted the same thing for Badalona. A coding agent found the open data and built the model.</p>
<p>The landmark buildings link to the scale models that students from the city's schools made for BDNLab's <a href="https://bdnlab.org/menudabadalona/descargas/" target="_blank" rel="noopener">Menuda Badalona</a> project.</p>
<p>Traffic, buses, Rodalies trains and the tram are simulated. The light follows the real time in Badalona (sun position) and, where the browser allows it, the current weather. Change both with the clock button. Facade colours and windows are approximate: they depend on each building's year of construction and use. Street and park trees are approximate: they are placed along streets and in green areas, not one by one.</p>
<p>If you spot something missing in your neighbourhood, let us know.</p>
<h3>Open data</h3>
<ul>
<li><b>Building footprints and storeys</b>: Spanish Cadastre (Dirección General del Catastro), INSPIRE service · <span class="lic">Cadastre licence (reuse with attribution)</span></li>
<li><b>Streets, railways, parks, beaches, water, coastline, breakwaters and mapped trees</b>: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · <span class="lic">ODbL</span></li>
<li><b>Terrain, building heights, roof shapes and tree heights</b>: LiDAR terrain and surface models 1 m 2021-2023, Institut Cartogràfic i Geològic de Catalunya (ICGC) · <span class="lic">CC BY 4.0</span></li><li><b>Roof colours</b>: ICGC orthophoto · <span class="lic">CC BY 4.0</span></li><li><b>Year of construction and building use</b>: Spanish Cadastre</li><li><b>Seabed and gaps</b>: Terrain Tiles (Mapzen / AWS Open Data)</li><li><b>Current weather</b>: <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> · <span class="lic">CC BY 4.0</span></li>
<li><b>Landmark scale models</b>: students of the schools taking part in Menuda Badalona, BDNLab · <span class="lic">CC BY-NC-SA 4.0</span></li>
</ul>
<h3>Getting around</h3>
<p><b>On a phone</b>, drag with one finger to move the map. Use two fingers to rotate, pinch to zoom or slide up and down to tilt the view. Double-tap to zoom in.</p>
<p><b>On a computer</b>, drag with the left mouse button to rotate the view or the right button to move across the map. Scroll to zoom or double-click where you want to go. You can also move with W, A, S and D (Q and E rotate).</p>
<p>Tap the compass to point north or “2D” to see the map from above. “Share” copies a link to the view you're looking at.</p>`
  }
};
