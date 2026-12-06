# Ideas pendientes

Ideas anotadas para más adelante. **Ninguna está implementada.**

## Orden propuesto

1. **Precio y potencia en el catálogo:** poco trabajo; da costos y ahorro en el informe mensual de inmediato.
2. **Motivo del cambio** en cada registro: un toque más, y mejora mucho la calidad de los datos.
3. **Réception de matériel:** inventario y precios reales.
4. **Points y plano interactivo:** la idea grande.

---

## 1. Datos nuevos en el catálogo "Opciones"

Se llenan una vez por producto. Todos los registros, también los antiguos, se benefician sin tocarlos.

| Columna | Para qué |
|---|---|
| **Prix unitaire** | Costo por mes, por piso y por categoría; presupuesto anual. |
| **Puissance (W)** | Ahorro de energía al pasar a LED. Muchas descripciones ya la traen ("15.5W"), así que la app puede leerla sola y proponerla. |
| **Durée de vie (h)** y **Garantie (mois)** | Detectar luces que fallan antes de tiempo y reclamar la garantía. |
| **Fournisseur** | A quién comprar y a quién reclamar. |

## 2. Datos nuevos en cada registro

Deben pedirse con el mínimo de esfuerzo: un toque, con un valor por defecto cuando se pueda.

| Columna | Para qué |
|---|---|
| **Motif**: `Grillée`, `Clignote`, `Cassée`, `Préventif`, `Conversion LED` | **Lo más valioso que falta.** Distingue una falla de una mejora y da la tasa real de fallas. |
| **Produit retiré** (solo en conversiones) | Seguir la transición a LED (p. ej. "F32T8 → tubo LED") y su ahorro. |
| **Temps (min)**, opcional, por bon o tournée y no por línea | Costo de mano de obra; muestra el tiempo que exige el mantenimiento. |

## 3. Hoja nueva "Réception de matériel"

- **Columnas:** Date, Id, Description, Quantité, Fournisseur, N° facture / bon de commande, Prix payé.
- **Inventario automático:** stock = recibido − usado, por producto.
- **Aviso** cuando un producto baja de un stock mínimo, que se define por producto en "Opciones".
- **Costos más exactos:** se usa el precio realmente pagado en lugar de un precio fijo.

## 4. Reciclaje

- **Por qué:** los tubos fluorescentes y otras lámparas con mercurio deben ir a reciclaje.
- **Qué registrar:** cuántas se envían y cuándo. Es una prueba de que la empresa cumple con el medio ambiente.
- **Qué calcula la app:** las lámparas retiradas pendientes de reciclar, a partir de los cambios de fluorescentes.

## 5. Informes que se vuelven posibles

- **Costo:** por mes, por piso, por zona y por categoría, y el presupuesto del año siguiente según la tendencia.
- **Tasa de fallas:** por producto y por punto, separando fallas de cambios preventivos y conversiones.
- **Transición a LED:** el % del edificio ya convertido, los watts ahorrados y el ahorro estimado en kWh y en dinero.
- **Garantía:** las luces que fallaron antes de su vida útil o dentro de la garantía.
- **Inventario:** el stock actual, los productos bajo el mínimo y el consumo previsto.
- **Mano de obra:** el tiempo por bon de travail o tournée.

---

## 6. Puntos de luz y plano interactivo

**Objetivo:** cada lugar del edificio donde hay luces es un **punto** con un código. Cada cambio de luces se asocia a un punto, de modo que cada punto tiene su propio historial.

### Código de los puntos: `piso-zona-número`

```
12-Z24-03
│   │   └─ número del punto dentro de la zona (no es una cantidad)
│   └───── zona tal como aparece en el plano
└───────── piso
```

- **Zonas repetidas:** cuando una zona tiene el mismo nombre en un piso (en el plano no hay nada más que las distinga), se le añade una letra en **orden de lectura**.
  - Con el plano en su orientación normal, se recorre de arriba abajo y de izquierda a derecha: la primera es A, la siguiente B (`12-Z24A-01`, `12-Z24B-01`).
  - Solo las zonas repetidas llevan letra.
  - Si una zona tiene partes separadas, cada parte cuenta como otra zona.
- **Número del punto:** se asigna en el mismo orden de lectura dentro de la zona. Un punto añadido más tarde recibe el siguiente número libre.
- **Formato:** sin espacios ni acentos, en mayúsculas, con números de 2 cifras (`SS1-Z10-02`, `16A-Z03-01`, `RDC-Z01-04`).
- **Un código no se cambia ni se reutiliza:** si un punto desaparece, se marca `Actif = Non`.
- **Lugares sin zona:** abreviación fija (`12-ESC-01`).
- **Ascensores:** el étage es la cabina y en el código va sin espacios ni signos: `ASC. # 22` da `ASC22-CAB-01`.

### Encontrar un punto en el plano

Un código no dice por sí solo dónde está el punto. Hacen falta referencias:

- **Etiqueta escrita en el plano (lo principal):** junto a cada luminaria o grupo, su número (`01`…`10`) y la letra de las zonas repetidas. Se hace una vez por piso, como en los planos eléctricos de arquitectura.
- **Columna Emplacement:** una descripción corta del lugar ("Pasillo frente a la puerta 1207").
- **Etiqueta física (opcional):** una pegatina con el código en la luminaria, el interruptor o el marco del techo.
- **Etapa 2:** al buscar el código se abre el plano con zoom sobre el punto, que parpadea, y ya no hace falta buscarlo con la vista.

El plano solo dice **dónde**. La categoría, la descripción y la cantidad están en la hoja Points y en la ficha del punto.

### Hoja nueva "Points"

**Columnas:** Point, Étage, Zone, N° point, Emplacement, Catégorie, Id, Description, Quantité, Actif, X, Y, Note.

- **N° point:** el número final del código (`07` en `10-Z32-07`), de tipo texto para no perder el cero. Repite lo que dice el código, como en Registros, para filtrar sin fórmulas.
- **Emplacement:** descripción corta del lugar ("Pasillo frente a la puerta 1007", "Toilettes hommes"), para reconocer el punto sin abrir el plano. Opcional.
- **Id:** el código del artículo en la hoja Opciones (p. ej. `FC-24`), el mismo que en Registros; con él salen Catégorie y Description.

- **Una fila = un punto del plano.** El código Point no se repite en la hoja.
- **Un punto es una lámpara, o un grupo de lámparas que siempre se cambia completo.** Si en un mismo lugar hay productos distintos (p. ej. fluorescentes y una PL), cada lámpara lleva su propio número de punto.
- **Obligatorias:** Point, Étage, Id y Quantité.
- **Quantité:** las luces instaladas en el punto. Al cambiar una lámpara se cambian todas sus luces (si se quema 1 de 3 neones, se cambian los 3), así que coincide con la cantidad de cada reemplazo en Registros.
- **Catégorie y Description:** repiten el catálogo para que la hoja se lea sola; la app las rellena a partir del Id.
- **X e Y:** posición en el plano, en % del ancho y del alto desde la esquina superior izquierda. La app las rellena al colocar el punto en la tarjeta "Plan de l'étage"; vacías = el punto aún no está en el plano.

### Relación entre Points y Registros

Es una relación **uno a muchos** por la columna **Point**: una fila en Points, muchos reemplazos en Registros.

- **Points es el estado actual** (lo que está instalado hoy) y **Registros es la historia** (cada reemplazo con fecha, bon o tournée, motivo y cantidad).
- **Ficha de un punto** (al buscar `15-Z32-24` o tocarlo en el plano): sus características salen de Points y su historial, de Registros filtrado por ese código.
- **El código es idéntico en las dos tablas:** lo arma la app (`15-Z32-24`), sin variantes como `15-z32-24` o `15-Z32-024`.
- **Un código nunca se renombra ni se reutiliza:** si cambiara, el historial quedaría huérfano. Si una lámpara se quita, se marca `Actif = Non` en vez de borrar la fila.
- **Un cambio de referencia actualiza Points:** en Changement de référence o Conversion LED, Registros guarda el antes (Produit retiré) y el después, y Points pasa al producto nuevo. **Ya hecho:** al guardar un registro con un motivo que pide el producto retirado, en un punto que Points tiene con otro artículo, la app pregunta si actualiza el punto (artículo, categoría y cantidad del registro).
- **Zone y N° point también quedan en Registros,** aunque salgan del código, para filtrar en la hoja sin fórmulas.

**Llenado automático desde Registros (ya hecho):** al guardar o editar un registro, Apps Script agrega a Points cada código Point que aún no está.
- Una fila por cada código Point distinto que aparezca en Registros.
- Artículo y cantidad del reemplazo **más reciente** de ese punto (el producto nuevo si hubo un cambio de referencia).
- Nota "à vérifier" solo si algo no cuadra: el mismo punto con cantidades distintas, o con dos artículos distintos en un mismo bon sin ser un cambio de referencia.
- Solo se agregan los puntos nuevos: una fila que ya está en Points nunca se modifica, así se conserva lo corregido a mano (Emplacement, cantidad, X, Y…).
- **Limpieza al borrar desde la app:** si se borra (o se cambia de punto) el único registro de un punto, su fila sale de Points, pero solo si Emplacement, X, Y y Note están vacías y el punto no se creó ni se corrigió desde la pestaña Points (Apps Script recuerda esos códigos en las propiedades del script, `APP_POINT_<código>`). Un punto real que deja de existir se marca `Actif = Non`, no se borra.

**Pestaña Points de la app (ya hecho):** para agregar los puntos marcados en el plano sin abrir la hoja ni esperar un reemplazo.
- Formulario: Étage, Zone y N° point (el código se ve antes de guardar), Emplacement recomendado pero opcional, artículo instalado, cantidad y nota. Si el código ya existe, la app lo avisa y propone abrirlo.
- **Plan en plein écran:** el botón "Agrandir" junto al título abre el plano a toda la pantalla, sin la barra de navegación. Arriba quedan en una fila el piso, "Placer un point" y "Fermer"; la ficha del punto va debajo del plano como una hoja que se pliega con la barrita (teléfono vertical) o a la derecha (teléfono horizontal y PC). En vertical el plano se abre llenando el alto. "Fermer", el botón atrás del teléfono o Échap lo cierran; "Modifier" y "Enregistrer un remplacement ici" también, porque llevan a un formulario fuera del plano.
- **Chercher un point (plan):** sobre el plano, un buscador por código ("9-Z15-02", "z15-02") o por emplacement ("couloir 2107"), con sugerencias. Cambia de piso si hace falta, centra el plano con zoom ×3 como mínimo, hace destellar el punto y abre su ficha. Si el punto no está ubicado, el aviso ofrece "Placer sur le plan"; con varios resultados se prefiere el del piso visible.
- **Historique por emplacement:** la búsqueda del historial también encuentra el emplacement del punto (hoja Points), y cada registro lo muestra junto al código del punto.
- **Colores de los puntos:** en el plano y en la pestaña Points cada punto lleva el color fijo de su categoría: PL rojo, Flux Compact verde, LED azul, Halogène naranja. Las gráficas de Stats conservan su paleta (allí el azul y el naranja son Bon de travail y Tournée).
- **Cruz al ajustar:** mientras un punto está en espera (colocar o mover), se dibuja como una cruz fina negra sin número; el centro de la cruz es el lugar exacto. Al validar vuelve a mostrarse con su número.
- **Historique du point:** cada reemplazo de la ficha muestra el Bon de travail, la Tournée o la Soumission con su número.
- **Ajuste fino al colocar o mover:** con "Déplacer", el punto queda en espera (rojo) en su lugar actual, sin tocar el plano; para un punto nuevo o aún no ubicado, el primer toque lo pone. Al lado aparece una poignée (cuatro flechas): al arrastrarla el punto se mueve igual, sin que el dedo lo tape. También: las flechas abajo a la izquierda (un toque = 1 píxel; mantener apretado repite y acelera) y las del teclado en el PC (Maj = 10 píxeles). Con un punto en espera, tocar otro lugar del plano no lo mueve. Se confirma con "Valider ici" (mover) o "Placer ici" (crear). Mientras hay un punto en espera, el plano muestra una cuadrícula tenue (cada 2,5 %, más marcada cada 10 %). Al arrastrarlo, si pasa a menos de 6 píxeles de la línea horizontal o vertical de otro punto del plano, se pega a ella y aparece una guía magenta; con las flechas no se pega, y la guía sale solo cuando queda exactamente alineado.
- **Points remplacés récemment:** en el plano, un punto con al menos un reemplazo en los últimos 30 días late (un halo rojo alrededor); los demás quedan fijos con el color de su categoría. Una línea arriba del plano dice cuántos laten, y al pasar sobre el punto se ve cuántas veces se cambió. Con "reducir movimiento" activado en el aparato, el halo queda fijo. El botón "Clignotement activé / désactivé" junto a esa línea apaga o enciende el parpadeo (se recuerda en el aparato).
- **Enregistrer un remplacement ici** (en la tarjeta y en la ficha del plano, solo puntos activos): abre Saisie con el piso, la zona, el número, el artículo y la cantidad del punto. Se conservan la tarea y su número, para registrar varios puntos de la misma visita; si el locataire elegido no ocupa ese piso, se vacía. No funciona mientras se modifica un registro.
- **Supprimer** (en la tarjeta y en la ficha del plano): borra el punto de Points y del plano, solo si no tiene reemplazos registrados; con historial, la app propone marcarlo `Actif = Non`. Apps Script vuelve a comprobarlo antes de borrar.
- Corregir un punto: Emplacement, artículo, cantidad, Actif y nota. El código no se cambia (el historial apunta a él) y X e Y solo cambian desde el plano.
- Lista con búsqueda y filtros por piso y zona; al tocar un punto se ven su nota y su historial de reemplazos.
- Sin conexión, los puntos quedan en el teléfono ("En attente d'envoi") y se envían al volver la red, como las notas.
- Saisie usa Points: sugiere sus zonas y números aunque nunca se hayan registrado, muestra el Emplacement junto al código y, si aún no se eligió artículo, propone el artículo y la cantidad del punto.

### Columnas de ubicación en Registros

En "Registros" hay tres columnas al final: **Zone** (`Z24`), **N° point** (`05`, guardado como texto) y **Point** (`10-Z24-05`, armado por la app). Quedan vacías en los registros antiguos o sin punto, y Apps Script las añade si faltan.

**Ya hecho:** en Saisie, los campos Zone y N° point (con sugerencias de lo ya usado en el piso), el código visible antes de guardar, "Enchaîner les lignes" que conserva la zona, la búsqueda por código en el Historique y los filtros Zone y Point en el tablero.

### Etapa 1: la base

- ~~**Saisie:** rellenar categoría, producto y cantidad desde Points~~ (hecho). Falta la búsqueda del Historique por Emplacement (p. ej. "Pasillo").
- ~~**Crear un punto** desde la app~~ (hecho: pestaña Points).
- **Ficha del punto:** se abre buscando el código o tocándolo en el Historique.
  - **Identificación:** código, piso, zona, Emplacement, Actif y nota.
  - **Lo instalado:** el producto con su categoría, descripción y cantidad.
  - **Resumen:**
    - número de cambios y de luces cambiadas;
    - último cambio;
    - intervalo medio entre cambios, para detectar puntos con problemas.
  - **Historial:** del más reciente al más antiguo. Cada cambio muestra:
    - fecha;
    - bon de travail o tournée y su número;
    - producto y cantidad;
    - locataire y nota.
  - **Botones:** "Registrar cambio aquí" (abre Saisie ya rellenado) y "Editar".

### Etapa 2: plano interactivo

**Primera versión (ya hecha, probada con un plano de prueba):**
- **Planos en Drive:** carpeta **Lightman › Plans**, un archivo por piso nombrado con el piso (`Étage 9.pdf`, `Étage SS1.png`). PDF (primera página), PNG o JPG. Apps Script solo los lee (acciones `getPlans` y `getPlan`, con el token completo). Otra carpeta: propiedad del script `PLANS_FOLDER_ID`. **La primera vez hay que autorizar Drive:** en el editor de Apps Script se ejecuta `listPlans` y se aceptan los permisos (sin eso, la app muestra « Autorisez l'accès à Google Drive »).
- **En la pestaña Points, tarjeta "Plan de l'étage":** se elige el piso; un PDF se convierte en la app a imagen de 4000 px (pdf.js) y se guarda en el teléfono (caché `lightman-plans`) para verlo sin conexión. Si el archivo cambia en Drive, se descarga de nuevo.
- **Zoom** hasta ×12 con dos dedos (o Ctrl + rueda en computadora) y con los botones + / − / plan completo, que flotan en la esquina del plano.
- **Placer un point:** se toca el plano y se indica la zona y el número; un punto ya existente se coloca ahí, uno nuevo se crea con Emplacement, categoría, artículo, cantidad y nota (todos opcionales). X e Y se guardan en Points en % del ancho y del alto.
- **Crear primero, ubicar después:** al guardar un punto nuevo, el aviso ofrece "Placer sur le plan"; cada tarjeta de la lista dice "Placé sur le plan" o "Pas encore sur le plan" y tiene el botón "Placer / Déplacer sur le plan". Sobre el plano, "À placer" lista los puntos del piso que faltan: un toque y luego el lugar.
- **Tocar un punto:** su ficha (Emplacement, artículo, nota e historial) con Modifier, Déplacer, Retirer du plan. En pantalla ancha, la ficha va a la derecha del plano.

**Falta:**
- **Vista "Plan":** eliges el piso y aparece el plano (a partir del PDF) con sus puntos, con zoom y desplazamiento con los dedos.
- **Puntos iluminados:** los que tuvieron cambios en el periodo elegido (mes, 3 meses, año o todo) se encienden, más intensos cuantos más cambios tienen. Los demás quedan en gris.
- **Al tocar un punto:** se abre su ficha; al buscar un código, el plano se centra en él.
- **Desde Saisie:** se puede elegir el punto directamente en el plano.
- **Planos:** **nunca en el repositorio, que es público.** Se guardan en una carpeta de Google Drive y se suben desde la app.
- **Por definir:**
  - ¿Cuántos PDF hay y cada piso es una sola página?
  - ¿Son planos vectoriales o escaneos?

---

## Antes de presentarlo a la dirección

- **Los datos son de la empresa:** bons, locataires y pisos. Conviene que la hoja pase a una cuenta de la empresa una vez autorizada.
- **Los planos tienen implicaciones de seguridad:** no se suben a una cuenta personal sin autorización. Hay que hablarlo antes de la etapa 2.
- **El repositorio solo tiene el código:** sin URL de la hoja, sin token y sin registros.
- **Presentación:**
  - Empezar por el **Rapport mensuel en PDF** de un mes reciente.
  - Explicar qué problema resuelve: consumo, dónde fallan las luces y cuánto cuesta.
  - Proponer los siguientes pasos como opción y preguntar dónde deben vivir los datos.
- **Points à surveiller:** en la pestaña Points, la lista de los puntos con 2 pannes o más en el período elegido (6 meses, 12 meses o todo), del que más falla al que menos, con cada cuánto falla y la última panne. Cuenta como panne todo reemplazo salvo Préventif, Conversion o Changement (sin motivo también cuenta), y varias líneas del mismo día en un punto cuentan una vez. Tocar un punto lo abre en el plano (o su ficha si no está colocado). En el plano, esos puntos llevan su número de pannes en una pastilla oscura, con un botón en la leyenda para ocultarlas.
- **Secciones plegables en Points:** Plan de l'étage, Points à surveiller, Nouveau point y Points enregistrés empiezan cerradas; tocar el título abre una y cierra las demás (acordeón). Las acciones que llevan a otra sección la abren solas: un punto de "Points à surveiller" o del buscador abre el plano, "Modifier" abre el formulario y un punto sin colocar abre la lista. En pantalla completa el título no pliega el plano.
- **Saisie en série:** interruptor en Saisie para muchas líneas seguidas (p. ej. 200 neones en una semana). Cada línea queda en el teléfono al instante, sin esperar al servidor, y se conservan la visita, el artículo, la cantidad y el motivo; solo se escribe el N° point (si el punto es conocido, su artículo y cantidad se ponen solos) y se toca el motivo si cambia. El motivo pasa justo debajo del punto. Una barra muestra cuántas líneas esperan, la última (con botón para anularla) y "Envoyer", que las manda todas en un solo envío; lo que no se envió sale solo al abrir la app. Un aviso de número de bon o tournée aceptado no se repite en cada línea.
