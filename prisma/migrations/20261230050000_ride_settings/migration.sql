-- F34: singleton ride defaults shared by every device.

BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[RallySettings] (
    [SettingsId] INT NOT NULL CONSTRAINT [DF_RallySettings_SettingsId] DEFAULT 1,
    [GasMilesToEmpty] INT NOT NULL CONSTRAINT [DF_RallySettings_GasMilesToEmpty] DEFAULT 250,
    [GasDwellMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_GasDwellMinutes] DEFAULT 10,
    [MealScheduledMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_MealScheduledMinutes] DEFAULT 720,
    [MealDwellMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_MealDwellMinutes] DEFAULT 45,
    [RestScheduledMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_RestScheduledMinutes] DEFAULT 1350,
    [RestDwellMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_RestDwellMinutes] DEFAULT 360,
    [BonusLayoverMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_BonusLayoverMinutes] DEFAULT 5,
    [GpsRefreshMinutes] INT NOT NULL CONSTRAINT [DF_RallySettings_GpsRefreshMinutes] DEFAULT 5,
    CONSTRAINT [PK_RallySettings] PRIMARY KEY CLUSTERED ([SettingsId]),
    CONSTRAINT [CK_RallySettings_Singleton] CHECK ([SettingsId] = 1)
);

INSERT INTO [dbo].[RallySettings] ([SettingsId]) VALUES (1);

COMMIT TRAN;

END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRAN;
    THROW;
END CATCH
