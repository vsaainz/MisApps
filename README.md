# Mis Apps — lanzador visual de aplicaciones

Un **panel web** (en `http://localhost:5050`) que reúne todas tus aplicaciones locales en un sitio: las ves en un cuadro de interruptores y las **arrancas, paras y abres** con un clic, sin acordarte de rutas, puertos ni scripts. Pensado para quien tiene muchos proyectos en el PC (webs, servicios, accesos directos) y quiere un único mando a distancia.

Hecho en **.NET (ASP.NET Core)**. Toda la configuración es un archivo JSON: añadir una app es copiar un bloque.

![Apps encendidas arriba, en amarillo, y apagadas debajo](docs/img/inicio.png)

| Buscar y encender | En el móvil |
|---|---|
| ![Búsqueda con una app encendiéndose](docs/img/buscar.png) | <img src="docs/img/movil.png" alt="La página en el móvil" width="260"> |

<details><summary>Tema oscuro</summary>

![La misma página en oscuro](docs/img/inicio_oscuro.png)

</details>

*(Las apps de las capturas son inventadas.)*

---

## ¿Qué hace?

- Muestra tus apps como **teclas de un cuadro de interruptores**: lo encendido, arriba y en amarillo; lo apagado, debajo y por categorías.
- Se busca **escribiendo directamente**, e Intro entra en la app (o la enciende y entra).
- Cada tecla sabe **arrancar**, **parar** y **abrir** su app, y te dice si está **encendida**.
- Soporta cuatro tipos de entrada:
  - **web** — tiene puerto y se abre en el navegador.
  - **servicio** — sin web; se vigila por su proceso.
  - **base** — tiene puerto pero no web (p. ej. una base de datos).
  - **enlace** — solo abre una URL ya publicada.
- **Ajustes** por app: interruptores con scripts (p. ej. activar/desactivar una regla del cortafuegos), que piden permiso de administrador solo cuando hace falta.
- Opción de **arrancar ciertas apps al iniciar Windows**.

## Puesta en marcha

1. Necesitas el **SDK de .NET**.
2. Copia la plantilla de configuración y edítala con tus apps:
   ```powershell
   copy MisApps\apps.example.json MisApps\apps.json
   ```
3. En `MisApps\appsettings.json`, ajusta `CarpetaRepositorio` a la carpeta donde tienes tus proyectos (las rutas `Carpeta` de cada app son **relativas** a esa).
4. Arranca el panel:
   ```powershell
   .\arrancar.ps1
   ```
   y abre **http://localhost:5050**.

> Tu `apps.json` real **no se sube** a este repositorio (está en `.gitignore`), porque lista tus rutas y proyectos privados. La plantilla `apps.example.json` enseña el formato.

## Probar la demo (sin .NET y sin arrancar nada)

```powershell
python demo\servidor_demo.py
```

y abre **http://127.0.0.1:5251**. Solo necesita Python. Usa las apps inventadas de `demo\apps_demo.json` e imita la API: puedes encender, apagar, cambiar ajustes y ver registros sin que se lance ningún programa. «Traductor de subtítulos» e «Impresora 3D» fallan a propósito para enseñar los errores.

## Formato de una app (`apps.json`)

```jsonc
{
  "Id": "mi-web",
  "Nombre": "Mi App Web",
  "Descripcion": "Qué es, en una línea.",
  "Icono": "🌐",
  "Color": "#4f46e5",
  "Categoria": "Demo",
  "Tecnologia": "Blazor · .NET",
  "Tipo": "web",                 // web | servicio | base | enlace
  "Carpeta": "RUTA\\A\\TU\\APP", // relativa a CarpetaRepositorio
  "ScriptArrancar": "arrancar.ps1",
  "ScriptParar": "parar.ps1",
  "Puerto": 5000,
  "Url": "http://localhost:5000",
  "AlIniciar": false             // true = arrancar al iniciar Windows
}
```

## Estructura del repositorio

```
MisApps/
├── arrancar.ps1              Arranca el panel
├── arrancar_inicio.ps1       Lo deja listo para arrancar al iniciar Windows
├── abrir_red_local.ps1       Permite verlo desde otros equipos de la red
├── demo/                     Demo con datos inventados (Python)
├── docs/img/                 Capturas
├── MisApps/                  El proyecto .NET
│   ├── Program.cs                API: /api/apps, arrancar/parar, ajustes
│   ├── Servicios/                Lógica (gestor de apps)
│   ├── wwwroot/                  La interfaz (web)
│   ├── apps.example.json         Plantilla de configuración
│   └── appsettings.json
└── .gitignore                Excluye tu apps.json real, build y logs
```

---

Hecho por [vsaainz](https://github.com/vsaainz) como proyecto personal.
