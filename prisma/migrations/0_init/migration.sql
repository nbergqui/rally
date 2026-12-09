BEGIN TRY

BEGIN TRAN;

-- CreateSchema
IF NOT EXISTS (SELECT * FROM sys.schemas WHERE name = N'dbo') EXEC sp_executesql N'CREATE SCHEMA [dbo];';

-- CreateTable
CREATE TABLE [dbo].[RallyBonuses] (
    [BonusID] INT NOT NULL IDENTITY(1,1),
    [BonusCode] VARCHAR(5) NOT NULL,
    [BonusName] VARCHAR(100) NOT NULL,
    [Points] INT NOT NULL,
    [Latitude] DECIMAL(9,4) NOT NULL,
    [Longitude] DECIMAL(9,4) NOT NULL,
    [AvailableHours] VARCHAR(50),
    [Description] TEXT,
    [Leg] INT NOT NULL,
    [Ordinal] INT NOT NULL,
    [Include] BIT NOT NULL CONSTRAINT [DF__tmp_ms_xx__Inclu__7D0E9093] DEFAULT 0,
    [Visited] BIT NOT NULL CONSTRAINT [DF__tmp_ms_xx__Visit__7E02B4CC] DEFAULT 0,
    [LayoverMinutes] INT NOT NULL CONSTRAINT [DF__tmp_ms_xx__Layov__7EF6D905] DEFAULT 10,
    CONSTRAINT [PK__tmp_ms_x__8E554708EC79DF36] PRIMARY KEY CLUSTERED ([BonusID])
);

-- CreateTable
CREATE TABLE [dbo].[RallyDirectionsCache] (
    [StartLatitude] DECIMAL(9,6) NOT NULL,
    [StartLongitude] DECIMAL(9,6) NOT NULL,
    [EndLatitude] DECIMAL(9,6) NOT NULL,
    [EndLongitude] DECIMAL(9,6) NOT NULL,
    [ResponseJson] NVARCHAR(max) NOT NULL,
    [CreatedAt] DATETIME2 NOT NULL CONSTRAINT [DF__RallyDire__Creat__756D6ECB] DEFAULT getutcdate(),
    CONSTRAINT [PK_RallyDirectionsCache] PRIMARY KEY CLUSTERED ([StartLatitude],[StartLongitude],[EndLatitude],[EndLongitude])
);

-- CreateTable
CREATE TABLE [dbo].[RallyLeg] (
    [LegId] INT NOT NULL IDENTITY(1,1),
    [Leg] INT NOT NULL,
    [CheckpointTime] DATETIME,
    [StartTime] DATETIME,
    CONSTRAINT [PK_BonusLeg] PRIMARY KEY CLUSTERED ([LegId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [IX_RallyDirectionsCache_Coordinates] ON [dbo].[RallyDirectionsCache]([StartLatitude], [StartLongitude], [EndLatitude], [EndLongitude]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
