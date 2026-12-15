-- Convert RallyRiderPosition from a singleton (Id = 1, manual PK) to an
-- append-only history table with IDENTITY Id. Preserves any existing row(s).

BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[RallyRiderPosition_new] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [Latitude] DECIMAL(9,6) NOT NULL,
    [Longitude] DECIMAL(9,6) NOT NULL,
    [UpdatedAt] DATETIME2 NOT NULL CONSTRAINT [DF_RallyRiderPosition_UpdatedAt_new] DEFAULT getutcdate(),
    CONSTRAINT [PK_RallyRiderPosition_new] PRIMARY KEY CLUSTERED ([Id])
);

SET IDENTITY_INSERT [dbo].[RallyRiderPosition_new] ON;

INSERT INTO [dbo].[RallyRiderPosition_new] ([Id], [Latitude], [Longitude], [UpdatedAt])
SELECT [Id], [Latitude], [Longitude], [UpdatedAt]
FROM [dbo].[RallyRiderPosition];

SET IDENTITY_INSERT [dbo].[RallyRiderPosition_new] OFF;

DROP TABLE [dbo].[RallyRiderPosition];

EXEC sp_rename N'dbo.RallyRiderPosition_new', N'RallyRiderPosition';
EXEC sp_rename N'PK_RallyRiderPosition_new', N'PK_RallyRiderPosition', N'OBJECT';
EXEC sp_rename N'DF_RallyRiderPosition_UpdatedAt_new', N'DF_RallyRiderPosition_UpdatedAt', N'OBJECT';

DECLARE @maxId INT;
SELECT @maxId = ISNULL(MAX([Id]), 0) FROM [dbo].[RallyRiderPosition];
DBCC CHECKIDENT (N'dbo.RallyRiderPosition', RESEED, @maxId);

CREATE NONCLUSTERED INDEX [IX_RallyRiderPosition_UpdatedAt]
ON [dbo].[RallyRiderPosition] ([UpdatedAt] DESC);

COMMIT TRAN;

END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRAN;
    THROW;
END CATCH
