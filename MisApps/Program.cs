using MisApps.Servicios;

// MisApps: escaparate y lanzador de todas las apps del repositorio.
// La página está en wwwroot/index.html y habla con esta API.
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<GestorApps>();
var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();

// Las órdenes que arrancan o paran procesos exigen esta cabecera: una web de fuera
// no puede ponerla sin permiso del navegador, así nadie dispara nada desde otra pestaña.
static bool FuncionPeticionPropia(HttpContext contexto) => contexto.Request.Headers["X-MisApps"] == "1";

app.MapGet("/api/apps", async (GestorApps gestor) => Results.Ok(await gestor.FuncionEstadosAsync()));

app.MapPost("/api/apps/{strId}/arrancar", async (string strId, HttpContext contexto, GestorApps gestor) =>
{
    if (!FuncionPeticionPropia(contexto)) return Results.StatusCode(403);
    try { return Results.Ok(new { strMensaje = await gestor.FuncionArrancarAsync(strId) }); }
    catch (Exception ex) { return Results.BadRequest(new { strMensaje = ex.Message }); }
});

app.MapPost("/api/apps/{strId}/parar", async (string strId, HttpContext contexto, GestorApps gestor) =>
{
    if (!FuncionPeticionPropia(contexto)) return Results.StatusCode(403);
    try { return Results.Ok(new { strMensaje = await gestor.FuncionPararAsync(strId) }); }
    catch (Exception ex) { return Results.BadRequest(new { strMensaje = ex.Message }); }
});

app.MapPost("/api/apps/{strId}/carpeta", (string strId, HttpContext contexto, GestorApps gestor) =>
{
    if (!FuncionPeticionPropia(contexto)) return Results.StatusCode(403);
    try { gestor.FuncionAbrirCarpeta(strId); return Results.Ok(new { strMensaje = "Carpeta abierta." }); }
    catch (Exception ex) { return Results.BadRequest(new { strMensaje = ex.Message }); }
});

app.MapGet("/api/apps/{strId}/ajustes", async (string strId, GestorApps gestor) =>
{
    try { return Results.Ok(await gestor.FuncionAjustesAsync(strId)); }
    catch (Exception ex) { return Results.BadRequest(new { strMensaje = ex.Message }); }
});

app.MapPost("/api/apps/{strId}/ajustes/{strAjuste}/{strOrden}", async (string strId, string strAjuste, string strOrden, HttpContext contexto, GestorApps gestor) =>
{
    if (!FuncionPeticionPropia(contexto)) return Results.StatusCode(403);
    if (strOrden != "activar" && strOrden != "desactivar") return Results.BadRequest(new { strMensaje = "Orden no válida" });
    try { return Results.Ok(new { strMensaje = await gestor.FuncionCambiarAjusteAsync(strId, strAjuste, strOrden == "activar") }); }
    catch (Exception ex) { return Results.BadRequest(new { strMensaje = ex.Message }); }
});

app.MapGet("/api/apps/{strId}/log", (string strId, GestorApps gestor) => Results.Text(gestor.FuncionLeerLog(strId)));

app.Run();
