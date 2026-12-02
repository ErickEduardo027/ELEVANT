using Elevant.Api.Controllers;
using Elevant.Application.Operations;
using Elevant.Domain.Enumerations;

namespace Elevant.IntegrationTests.Api;

/// <summary>
/// CN-51: the document summary shows the stand as the apps show it («A1»), while the signed content and its hash keep
/// the code «Datos maestros» stores («A01»).
/// </summary>
public sealed class OperationDocumentSummaryStandCodeTests
{
    private static OperationDocumentContent Content(string? position) => new(
        OperationDocumentRules.SchemaVersion, OperationDocumentKind.ServiceOrder, "F-RAM-AVL-MAG 04", "Rev. 02, 2023",
        "Orden de servicio", "PUJ000000123",
        new DocumentFlightHeader("PUJ", "Aeropuerto Internacional de Punta Cana", "America/Santo_Domingo",
            "PUJ-OP-2026-1180", new DateOnly(2026, 11, 14), "Copa Airlines", "CM", "CM1234", "PTY",
            new DateTimeOffset(2026, 11, 14, 15, 5, 0, TimeSpan.Zero), "CM1235", "PTY",
            new DateTimeOffset(2026, 11, 14, 16, 40, 0, TimeSpan.Zero), "B738", "HP1845", position, 152, 148, 79016,
            "Pedro Guzmán"),
        [], [], "USD", 0m, "Credit", [], [], [], [], []);

    private static OperationDocumentsView View(OperationDocumentContent content) => new(Guid.NewGuid(),
        [new OperationDocumentData(content, OperationDocumentRules.Sha256Of(OperationDocumentRules.CanonicalJson(content)),
            OperationDocumentRules.RolesFor(content.Kind), [], [])], []);

    [Theory]
    [InlineData("A01", "A1")]
    [InlineData("BN06", "BN6")]
    [InlineData("A10", "A10")]
    [InlineData("E2E-XXXX-1", "E2E-XXXX-1")]
    [InlineData(null, null)]
    public void TheSummaryShowsTheDisplayCodeAndTheHashIsTheOneOfTheStoredContent(string? stored, string? shown)
    {
        var content = Content(stored);
        var canonical = OperationDocumentRules.CanonicalJson(content);

        var document = Assert.Single(OperationDocumentResponseMapper.Map(View(content)).Documents);

        Assert.Equal(shown, document.Summary.Position);
        Assert.Equal(OperationDocumentRules.Sha256Of(canonical), document.ContentSha256);
        Assert.Equal(stored, content.Flight.Position);
        Assert.Equal(canonical, OperationDocumentRules.CanonicalJson(content));
    }
}
