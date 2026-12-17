using Elevant.Application.Commercial;

namespace Elevant.UnitTests.Application;

public sealed class ContractSignerRulesTests
{
    [Theory]
    [InlineData("Ana Pérez", "Gerente comercial")]
    [InlineData("María O’Neil-Núñez", "Director de operaciones (SDQ)")]
    [InlineData("J. R. Martínez", "VP Finanzas & Administración 2")]
    public void AcceptsTheAccessRequestFormat(string name, string title)
    {
        Assert.True(ContractSignerRules.HasValidLength(name, title));
        Assert.True(ContractSignerRules.HasValidFormat(name, title));
    }

    [Theory]
    [InlineData("Luis Marte 2", "Director")]
    [InlineData("-Luis", "Director")]
    [InlineData("Luis <b>", "Director")]
    [InlineData("Luis Marte", "## $$")]
    [InlineData("Luis Marte", "12")]
    [InlineData("Luis Marte", "Director!")]
    public void RefusesSymbolsDigitsInNamesAndCargosWithoutLetters(string name, string title) =>
        Assert.False(ContractSignerRules.HasValidFormat(name, title));

    [Theory]
    [InlineData("Al", "Director")]
    [InlineData("Luis Marte", "D")]
    [InlineData(null, "Director")]
    [InlineData("Luis Marte", null)]
    public void RefusesNamesAndCargosOutOfRange(string? name, string? title) =>
        Assert.False(ContractSignerRules.HasValidLength(name, title));

    [Fact]
    public void LengthLimitsAreTheSignatureOnes()
    {
        Assert.True(ContractSignerRules.HasValidLength(new string('a', 160), new string('b', 120)));
        Assert.False(ContractSignerRules.HasValidLength(new string('a', 161), "Director"));
        Assert.False(ContractSignerRules.HasValidLength("Luis Marte", new string('b', 121)));
    }
}
