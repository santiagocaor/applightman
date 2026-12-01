# Ideas pendientes

Ideas anotadas para más adelante. Ninguna está implementada.

## Puntos de luz y plano interactivo

**Objetivo:** cada lugar del edificio donde hay luces es un **punto** con un código (`12-007` = piso 12, punto 7). Cada cambio de luces se asocia a un punto, de modo que cada punto tiene su propio historial.

### Etapa 1: la base

- **Hoja nueva "Points"** en Google Sheets, con una fila por punto y por producto. Describe lo que hay instalado y dónde; casi no cambia.
- **Columna nueva "Point"** al final de "Registros", con el código del punto.
  - Para los registros antiguos o sin punto queda vacía.
  - Apps Script la añade solo.
- **Saisie:** un campo **Point**, opcional y filtrado por étage, con búsqueda. Al elegir un punto se rellenan solos la categoría, el producto y la cantidad propuesta.
- **Ficha del punto:** el producto y la cantidad instalada, más el historial (fechas, bon de travail o tournée, cantidades). Se abre buscando el código o tocándolo en el Historique.
- **Columnas de "Points":** Point, Étage, Zone, Emplacement, Catégorie, Id, Description, Quantité, Actif, X, Y, Note.
  - Obligatorias: Point, Étage, Id y Quantité.
  - Si un punto tiene dos productos, son dos filas con el mismo código.
- **Valores propuestos:**
  - Código: **piso-zona-número**, siguiendo las zonas del plano (`12-Z24-03`).
    - Zonas con el mismo nombre en un piso (en el plano no hay nada más que las distinga): se les añade una letra en **orden de lectura**.
      - Con el plano en su orientación normal, se recorre de arriba abajo y de izquierda a derecha: la primera es A, la siguiente B (`12-Z24A-01`, `12-Z24B-01`).
      - Solo las zonas repetidas llevan letra.
      - La letra se escribe en el plano una vez.
    - Sin espacios ni acentos, en mayúsculas y con números de 2 cifras.
    - Un código no se cambia ni se reutiliza.
    - Lugares sin zona: abreviación fija (`12-ESC-01`).
  - Ascensores: cada cabina es un punto (`ASC22`).
  - Punto: opcional al registrar.
  - Cantidad: se propone completa.

### Etapa 2: plano interactivo

- **Vista "Plan":** eliges el piso y aparece el plano (a partir del PDF) con sus puntos. Permite zoom y desplazamiento con los dedos.
- **Puntos iluminados:** los que tuvieron cambios en el periodo elegido (mes, 3 meses, año o todo) se encienden en color, más intenso cuantos más cambios tienen. Los demás quedan en gris.
- **Al tocar un punto:** se abre su ficha con el historial.
- **Modo edición:** se toca el plano para colocar un punto (X/Y en %) o se arrastra para moverlo.
- **Desde Saisie:** se puede elegir el punto directamente en el plano.
- **Planos:** **nunca en el repositorio, que es público.** Se guardan en una carpeta de Google Drive y se suben desde la app.
- **Por definir:**
  - ¿Cuántos PDF hay y cada piso es una sola página?
  - ¿Son planos vectoriales o escaneos?
  - ¿Drive o solo el teléfono?
