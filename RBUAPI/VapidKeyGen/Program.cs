using WebPush;

var keys = VapidHelper.GenerateVapidKeys();

Console.WriteLine("VAPID key pair (URL-safe Base64) for WebPush");
Console.WriteLine();
Console.WriteLine($"PublicKey : {keys.PublicKey}");
Console.WriteLine($"PrivateKey: {keys.PrivateKey}");
Console.WriteLine();
Console.WriteLine("Paste into appsettings.json:");
Console.WriteLine();
Console.WriteLine(
    $$"""
      "Vapid": {
        "PublicKey": "{{keys.PublicKey}}",
        "PrivateKey": "{{keys.PrivateKey}}",
        "Subject": "mailto:crhrbu@example.com"
      }
    """);
