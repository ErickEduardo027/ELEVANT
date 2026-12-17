using System.Text.RegularExpressions;

namespace Elevant.Application.Commercial;

/// <summary>
/// Name and cargo of a contract signer (16-dic): the same lengths the signature always had (name 3-160, cargo 2-120)
/// and the same format the airline access request applies to its representative, so the signed document never
/// carries symbols, digits in a name or a cargo without letters.
/// </summary>
public static partial class ContractSignerRules
{
    /// <summary>Problem Details code of a name or cargo with the right length but an invalid format.</summary>
    public const string FormatInvalidCode = "signer_format_invalid";

    /// <summary>True when the trimmed name and cargo have the accepted lengths.</summary>
    public static bool HasValidLength(string? name, string? title) =>
        name is { Length: >= 3 and <= 160 } && title is { Length: >= 2 and <= 120 };

    /// <summary>True when the trimmed name and cargo follow the access-request format.</summary>
    public static bool HasValidFormat(string name, string title) =>
        NamePattern().IsMatch(name) && Letters(name) >= 2 && TitlePattern().IsMatch(title) && Letters(title) >= 2;

    private static int Letters(string value) => value.Count(char.IsLetter);

    // Mirrors NAME_PATTERN and TITLE_PATTERN of public-web's access request (letters, marks, and only . ' ’ -
    // in a name; also ASCII digits , & / ( ) in a cargo).
    [GeneratedRegex(@"^[\p{L}\p{M}][\p{L}\p{M} .'’\-]*$", RegexOptions.CultureInvariant)]
    private static partial Regex NamePattern();

    [GeneratedRegex(@"^[\p{L}\p{M}0-9][\p{L}\p{M}0-9 .,'’&/()\-]*$", RegexOptions.CultureInvariant)]
    private static partial Regex TitlePattern();
}
